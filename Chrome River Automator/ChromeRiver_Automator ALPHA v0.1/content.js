(function() {
// --- CONFIGURATION CONSTANTS ---

// New map defining currency, location name, expense cap (max amount), and LUNCH LIMIT
// If amount is <= lunchLimit, Meal Type is 'Lunch'. Else, 'Dinner'.
const CURRENCY_CONFIG = {
    'SGD': { location: 'Singapore', cap: 80.00, lunchLimit: 30.00 },
    'MYR': { location: 'Malaysia', cap: 210.00, lunchLimit: 80.00 },
    'PHP': { location: 'Philippines', cap: 2500.00, lunchLimit: 1050.00 }, // Extrapolated based on image pattern or default
    'THB': { location: 'Thailand', cap: 1600.00, lunchLimit: 600.00 },
    'IDR': { location: 'Indonesia', cap: 700000.00, lunchLimit: 260000.00 },
    'VND': { location: 'Vietnam', cap: 1100000.00, lunchLimit: 400000.00 },
};

// Default fallback if currency isn't found
const DEFAULT_MEAL_TYPE = "Dinner"; 
const MAX_RETRIES = 10;
const RETRY_DELAY_MS = 300; 
// ---------------------------------------------

// --- DOM SELECTORS (CRUCIAL: MUST BE UPDATED FOR YOUR CHROME RIVER INSTALLATION) ---
const SELECTORS = {
    // READ FROM CHROME RIVER's DOWNLOADED DETAILS
    DOWNLOADED_DETAILS_CONTAINER: '.lineitem-transaction-details-item-content[data-ui="transactionDetailContent"]', 
    DATE_DETAIL_LABEL: 'Transaction Date', 
    AMOUNT_DETAIL_LABEL: 'Amount Spent', 

    // WRITE TO FORM FIELDS
    TRANSACTION_DATE: '#transactionDate', 
    LOCATION_SELECT: '#VATLocation', 
    CURRENCY_SELECT: '#currencyCodeSpent',       
    AMOUNT_INPUT: '#amount',             
    MEAL_TYPE_SELECT: '#TypeFoodBeverage',    // Type of Meal dropdown
    WORKING_FROM_HOME_SELECT: '#WorkingFromHome', 
    MEAL_RELATED_GOV_SELECT: '#GovMeal', 
    
    // Status and UI
    FORM_HEADER: 'h1, h2, h3, .emburse-modal-header-title', 
    STATUS_AREA: '#automation-status-message' 
};

// --- UTILITY FUNCTIONS ---

/**
 * Utility function to introduce a delay.
 * @param {number} ms - Milliseconds to wait.
 */
function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Helper to focus, set value, and dispatch input/change events for the combo box.
 * UPDATED: Now sends keydown/keyup events to force the search to trigger.
 * @param {HTMLElement} el - The input element.
 * @param {string} value - The text value to type.
 */
function crTypeInto(el, value) {
  el.focus();
  el.click(); // Sometimes clicking first helps "wake up" the field

  const prev = el.value;
  el.value = value;

  // 1. Simulate keydown (as if pressing a key)
  el.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'a' }));
  
  // 2. Simulate input (the value changing)
  el.dispatchEvent(new Event('input',  { bubbles: true }));
  
  // 3. Simulate keyup (lifting finger off key - usually triggers the search)
  el.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, key: 'a' }));

  if (prev !== value) {
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }
}

/**
 * **ROBOTIC UI HELPER**
 * Selects a value in a Chrome River ComboBox by simulating the user typing,
 * waiting for the dropdown, and clicking the resulting option.
 * * @param {string} fieldSelector - The CSS selector for the input field (#VATLocation).
 * @param {string} visibleText - The full text of the option to select (e.g., 'Singapore').
 * @param {object} options - Configuration options (minPrefixLength, maxWaitMs, exact).
 * @returns {Promise<boolean>} - True if selection was successful, false otherwise.
 */
async function setChromeRiverComboValue(fieldSelector, visibleText, options = {}) {
  const {
    minPrefixLength = 3,
    maxWaitMs = 10000,
    pollIntervalMs = 100,
    exact = true,
    log = console,
  } = options;

  const input = document.querySelector(fieldSelector);
  if (!input) {
    log.warn(`[CR Combo: ${fieldSelector}] No input found for selector`);
    return false;
  }
  
  // 1) Trigger async search with a prefix to show results
  const prefix = visibleText.slice(0, Math.max(1, minPrefixLength));
  crTypeInto(input, prefix);
  
  log.log(`[CR Combo: ${fieldSelector}] Typing prefix '${prefix}'. Waiting for results...`);

  // 2) Wait for visible results wrapper tied to this field
  const start = Date.now();
  let wrapper = null;

  while ((Date.now() - start) < maxWaitMs) {
    // Check for the known wrapper element
    const comboWrapper = input.closest('[data-qa="comboBoxWrapper"]');
    if (!comboWrapper) {
        log.warn(`[CR Combo: ${fieldSelector}] No [data-qa="comboBoxWrapper"] ancestor found.`);
        break;
    }

    // Check for the visible results dropdown inside the wrapper
    wrapper = comboWrapper.querySelector('[data-ui="resultsWrapper"]:not(.hide)');
    if (wrapper) break;

    await delay(pollIntervalMs);
  }

  if (!wrapper) {
    log.warn(`[CR Combo: ${fieldSelector}] Results wrapper did not appear within ${maxWaitMs}ms.`);
    return false;
  }
  
  log.log(`[CR Combo: ${fieldSelector}] Dropdown results appeared. Searching candidates for: '${visibleText}'`);

  // 3) Find candidate options
  const resultsRegion = wrapper.querySelector('[data-region="resultsRegion"]') || wrapper;
  
  // Collect all leaf nodes with text content (these are the selectable options)
  let candidates = Array.from(resultsRegion.querySelectorAll('*'))
    .filter(node => node.childElementCount === 0 && node.textContent && node.textContent.trim());

  if (exact) {
    // Exact match is required (case sensitive, trim needed)
    candidates = candidates.filter(n => n.textContent.trim() === visibleText);
  } else {
    // Contains match (case insensitive)
    const needle = visibleText.toLowerCase();
    candidates = candidates.filter(n => n.textContent.trim().toLowerCase().includes(needle));
  }

  if (!candidates.length) {
    log.warn(`[CR Combo: ${fieldSelector}] No option found matching '${visibleText}'.`);
    return false;
  }
  if (candidates.length > 1) {
    log.info(`[CR Combo: ${fieldSelector}] Multiple options found for '${visibleText}', using first match.`);
  }

  // 4) Click the option (runs Chrome River’s internal selection logic)
  const optionNode = candidates[0];
  log.log(`[CR Combo: ${fieldSelector}] Clicking option: ${optionNode.textContent.trim()}`);
  optionNode.click();

  // 5) Kick validation manually
  input.blur();
  input.dispatchEvent(new Event('change', { bubbles: true }));
  // Dispatch proprietary Parsley event (if Parsley is listening for it)
  input.dispatchEvent(new Event('parsleyValidate', { bubbles: true }));

  try {
    // Explicitly call Parsley's validate() method if jQuery and the Parsley instance exists
    if (window.jQuery) {
      const parsleyField = window.jQuery(input).data().parsleyField;
      if (parsleyField) {
          log.log(`[CR Combo: ${fieldSelector}] Explicitly running Parsley validation.`);
          parsleyField.validate();
      }
    }
  } catch (e) {
    log.debug(`[CR Combo: ${fieldSelector}] Parsley validate failed silently in try/catch.`, e);
  }

  log.log(`[CR Combo: ${fieldSelector}] Selection and validation sequence complete. Success: true`);
  return true;
}


/**
 * Robustly finds the text content of a value in the "Downloaded Details" table 
 * based on its label. (Function remains unchanged)
 */
function getDownloadedDetailValue(labelText) {
    const container = document.querySelector(SELECTORS.DOWNLOADED_DETAILS_CONTAINER);
    if (!container) {
        console.error(`Downloaded Details container not found. Check the selector: ${SELECTORS.DOWNLOADED_DETAILS_CONTAINER}`);
        return null;
    }

    // Find the label element within the container
    const labelElement = Array.from(container.querySelectorAll('*')).find(el => 
        el.textContent.trim() === labelText && el.tagName !== 'INPUT'
    );

    if (labelElement && labelElement.nextElementSibling) {
        return labelElement.nextElementSibling.textContent.trim();
    }
    
    console.error(`Could not find value for label: "${labelText}". Check the DOM structure.`);
    return null;
}

/**
 * Extracts numeric amount and currency code from a string. (Function remains unchanged)
 */
function parseAmountAndCurrency(amountString) {
    if (!amountString) return null;
    const parts = amountString.toUpperCase().split(' ').filter(p => p.trim());
    
    if (parts.length >= 2) {
        let amountPart, currencyPart;

        if (!isNaN(parseFloat(parts[0]))) {
            amountPart = parts[0];
            currencyPart = parts[1];
        } else if (!isNaN(parseFloat(parts[1]))) {
            amountPart = parts[1];
            currencyPart = parts[0];
        } else {
            const match = amountString.match(/([\d.,]+)\s*([A-Z]{3})/i);
            if (match) {
                amountPart = match[1];
                currencyPart = match[2];
            } else {
                console.error("Could not parse amount or currency from:", amountString);
                return null;
            }
        }

        const amount = parseFloat(amountPart.replace(/,/g, ''));
        const currency = currencyPart.replace(/[^A-Z]/gi, '').toUpperCase();
        
        if (!isNaN(amount) && currency.length === 3) {
            return { amount, currency };
        }
    }
    return null;
}

/**
 * Injects a status message box into the form for user feedback. (Function remains unchanged)
 */
function createStatusMessageArea() {
    let statusArea = document.querySelector(SELECTORS.STATUS_AREA);
    
    // Create if it doesn't exist
    if (!statusArea) {
        console.log("Creating new status message area..."); 
        statusArea = document.createElement('div');
        statusArea.id = SELECTORS.STATUS_AREA.substring(1); 
        document.body.appendChild(statusArea);
    }

    // ALWAYS Apply styles (Force update position even if element exists)
    Object.assign(statusArea.style, {
        position: 'fixed',
        top: 'auto',                // <--- RESET TOP: Crucial for moving it down
        bottom: '20px',             // Bottom Left
        left: '20px',               // Left 20px
        right: 'auto',              // Reset Right
        zIndex: '2147483647',       // Max Integer value to stay on top
        maxWidth: '400px',
        padding: '15px 20px',
        backgroundColor: '#28a745', // Green background
        color: '#ffffff',           // White text
        border: 'none',
        borderRadius: '8px',
        boxShadow: '0 4px 12px rgba(0,0,0,0.3)',
        fontFamily: 'Arial, sans-serif',
        fontSize: '15px',
        textAlign: 'left',          // Left aligned text
        fontWeight: 'bold',
        transition: 'all 0.3s ease',
        display: 'block',
        visibility: 'visible',
        opacity: '1'
    });

    statusArea.innerHTML = '<strong style="display:block; margin-bottom:5px;">Expense Automation</strong> Initializing...';
    
    return statusArea;
}

/**
 * Updates the form fields with data derived from Downloaded Details and fixed constants.
 */
async function updateFormFields(parsedDetails) {
    const statusArea = document.querySelector(SELECTORS.STATUS_AREA);
    if (!statusArea) { console.error("Status area not found."); return; }
    
    try {
        const { date, amount, currency } = parsedDetails;
        
        const currencyData = CURRENCY_CONFIG[currency];
        
        let finalCurrency = currency;
        let standardizedLocation;
        let finalAmount = amount;
        let determinedMealType = DEFAULT_MEAL_TYPE; // Default to Dinner
        let capMessage = '';
        
        // Determine location, cap, and Meal Type
        if (currencyData) {
            standardizedLocation = currencyData.location;
            const maxCap = currencyData.cap;
            
            // Logic: Expense Cap
            if (amount > maxCap) {
                finalAmount = maxCap;
                capMessage = `<br>(Capped from ${amount.toFixed(2)} to ${maxCap.toFixed(2)} ${finalCurrency})`;
            }

            // Logic: Meal Type Determination (Lunch vs Dinner)
            // If amount <= lunchLimit, it's Lunch. Otherwise, Dinner.
            if (currencyData.lunchLimit && amount <= currencyData.lunchLimit) {
                determinedMealType = "Lunch";
            } else {
                determinedMealType = "Dinner";
            }
            
        } else {
            // Unrecognized currency fallback
            statusArea.style.backgroundColor = '#ffc107'; // Amber/Yellow
            statusArea.style.color = '#000000';           // Black text
            statusArea.innerHTML = `<strong>Automation Warning</strong><br>Unrecognized currency (${currency}). Using currency code as Location name.`;
            standardizedLocation = currency; 
        }

        // --- WRITE TO FORM FIELDS ---
        
        // 1. Date (Simple input)
        const dateInput = document.querySelector(SELECTORS.TRANSACTION_DATE);
        if (dateInput && date) {
            dateInput.value = date;
            dateInput.dispatchEvent(new Event('change', { bubbles: true }));
        }
        
        // 2. Currency (Standard Select dropdown) - IMPORTANT: Set this first!
        const currencySelect = document.querySelector(SELECTORS.CURRENCY_SELECT);
        if (currencySelect && finalCurrency) {
            currencySelect.value = finalCurrency;
            currencySelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // 3. Location - Use ROBOTIC UI HELPER (Contains Match, Prefix 3, Wait 10s)
        let locationStatus = 'Skipped';
        if (standardizedLocation) {
            statusArea.innerHTML = `<strong>Expense Automation</strong><br>Setting Location to ${standardizedLocation}...`;
            const locationSuccess = await setChromeRiverComboValue(
                SELECTORS.LOCATION_SELECT, 
                standardizedLocation,
                { 
                    exact: false, 
                    minPrefixLength: 3, // Increased from 1 to 3
                    maxWaitMs: 10000    // Increased from 5000 to 10000
                } 
            );
            locationStatus = locationSuccess ? standardizedLocation : 'Failed (UI Robot)'; 
        }

        // 4. Amount Spent (Simple input)
        const amountInput = document.querySelector(SELECTORS.AMOUNT_INPUT);
        if (amountInput) {
            // Handle currencies with high decimal precision before toFixed(2)
            let displayAmount = finalAmount;
            if (['IDR', 'VND'].includes(finalCurrency)) {
                // For currencies with large numbers and no cents
                displayAmount = Math.round(finalAmount);
            } else {
                displayAmount = finalAmount.toFixed(2);
            }
            
            amountInput.value = displayAmount;
            amountInput.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // 5. Type of Meal: Determined Dynamically
        let mealStatus = 'Skipped';
        if (determinedMealType) {
            statusArea.innerHTML = `<strong>Expense Automation</strong><br>Setting Meal Type to ${determinedMealType}...`;
            const mealSuccess = await setChromeRiverComboValue(SELECTORS.MEAL_TYPE_SELECT, determinedMealType); 
            mealStatus = mealSuccess ? determinedMealType : 'Failed (UI Robot)';
        }

        // 6. Working from home? -> No (Standard Select dropdown)
        const wfhSelect = document.querySelector(SELECTORS.WORKING_FROM_HOME_SELECT);
        if (wfhSelect) {
            wfhSelect.value = 'No';
            wfhSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }
        
        // 7. Meal related to government? -> No (Standard Select dropdown)
        const govSelect = document.querySelector(SELECTORS.MEAL_RELATED_GOV_SELECT);
        if (govSelect) {
            govSelect.value = 'No';
            govSelect.dispatchEvent(new Event('change', { bubbles: true }));
        }

        // Update Final Status Message - Success Style
        statusArea.style.backgroundColor = '#28a745'; // Green
        statusArea.style.color = '#ffffff';           // White
        
        const finalDisplayAmount = (['IDR', 'VND'].includes(finalCurrency) ? Math.round(finalAmount) : finalAmount.toFixed(2));

        statusArea.innerHTML = `
            <strong>Automation Complete!</strong><br>
            Location: ${locationStatus}<br>
            Meal Type: ${mealStatus}<br>
            Amount: ${finalCurrency} ${finalDisplayAmount} ${capMessage}<br>
            Please review and Submit.
        `;
        
        setTimeout(() => {
            if (statusArea) statusArea.style.display = 'none';
        }, 10000);

    } catch (e) {
        console.error("Error updating form fields:", e);
        if (statusArea) {
            statusArea.style.backgroundColor = '#dc3545'; // Red background
            statusArea.style.color = '#ffffff';           // White text
            statusArea.innerHTML = `<strong>Automation Error</strong><br>Could not fill form. Check console for details.`;
        }
    }
}

/**
 * Main function to initiate the expense automation workflow. (Function remains unchanged)
 */
async function automateExpenseWorkflow() {
    const statusArea = createStatusMessageArea();
    statusArea.innerHTML = '<strong>Expense Automation</strong><br>Reading Downloaded Details...';

    const amountString = getDownloadedDetailValue(SELECTORS.AMOUNT_DETAIL_LABEL);
    const parsedAmount = parseAmountAndCurrency(amountString);

    if (!parsedAmount) {
        statusArea.style.backgroundColor = '#dc3545'; // Red
        statusArea.style.color = '#ffffff';           // White
        statusArea.innerHTML = `<strong>Error</strong><br>Could not read "Amount Spent". Value found: "${amountString}"`;
        return;
    }

    const date = getDownloadedDetailValue(SELECTORS.DATE_DETAIL_LABEL);
    if (!date) {
        statusArea.style.backgroundColor = '#dc3545'; // Red
        statusArea.style.color = '#ffffff';           // White
        statusArea.innerHTML = `<strong>Error</strong><br>Could not read "Transaction Date".`;
        return;
    }
    
    await updateFormFields({ date, amount: parsedAmount.amount, currency: parsedAmount.currency });
}


// --- Initialization: Function to run the automation on demand ---

async function runAutomationOnDemand() {
    let success = false;
    let retries = 0;
    const statusArea = createStatusMessageArea(); 

    try {
        const allHeaders = document.querySelectorAll(SELECTORS.FORM_HEADER);
        const formHeader = Array.from(allHeaders).find(h => h.textContent.includes('Meals / Drinks'));
        
        if (!formHeader) {
            statusArea.style.backgroundColor = '#ffc107'; // Amber
            statusArea.style.color = '#000000';           // Black
            statusArea.innerHTML = '<strong>Action Required</strong><br>Please open the "Meals / Drinks" expense form and click the button again.';
            return false;
        }

        let detailsContainer = null;
        let amountValue = null;
        
        while (retries < MAX_RETRIES) {
            detailsContainer = document.querySelector(SELECTORS.DOWNLOADED_DETAILS_CONTAINER);
            if (detailsContainer) {
                amountValue = getDownloadedDetailValue(SELECTORS.AMOUNT_DETAIL_LABEL);
                if (amountValue) {
                    break; 
                }
            }

            statusArea.innerHTML = `<strong>Automation Status</strong><br>Waiting for receipt data... (Attempt ${retries + 1}/${MAX_RETRIES})`;
            
            retries++;
            if (retries < MAX_RETRIES) {
                await delay(RETRY_DELAY_MS);
            }
        }

        if (detailsContainer && amountValue) {
            await automateExpenseWorkflow(); 
            success = true;
        } else {
             statusArea.style.backgroundColor = '#dc3545'; // Red
             statusArea.style.color = '#ffffff';           // White
             statusArea.innerHTML = `<strong>Automation Error</strong><br>Timed out waiting for receipt data. Please ensure the receipt is fully loaded.`;
             success = false;
        }
    } catch (e) {
        console.error("Critical error during automation check:", e);
        success = false;
    }
    return success;
}


// --- Message Listener: Fix Chrome Extension Communication Error ---

chrome.runtime.onMessage.addListener(
    function(request, sender, sendResponse) {
        if (request.action === "runAutomation") {
            console.log("Received 'runAutomation' command from extension button.");
            
            // This is the minimal, error-free way to run detached async code.
            setTimeout(() => {
                runAutomationOnDemand().then(() => {
                    console.log("Automation task finished.");
                }).catch(error => {
                    console.error("Error during background automation task (in detached promise):", error);
                });
            }, 0);
            
            // Return true to signal that the message will be handled asynchronously.
            // Even though the actual response is no longer needed, this stops the timeout error 
            // from the sender script that is expecting a response.
            return true; 
        }
    }
);

console.log("Expense Automator Content Script Loaded. Waiting for the extension button to be clicked.");

})(); // IIFE wrapper added here