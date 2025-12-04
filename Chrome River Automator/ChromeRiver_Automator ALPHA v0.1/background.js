// Listener for when the extension button (action) is clicked
chrome.action.onClicked.addListener((tab) => {
    if (tab.id) {
        // Step 1: Inject the content script into the active tab/frame
        // The crucial fix is adding allFrames: true to ensure the script
        // is injected into any iFrame where the Chrome River expense form might live.
        chrome.scripting.executeScript({
            target: { 
                tabId: tab.id,
                allFrames: true // <-- THIS IS THE FIX for iFrame/scope issues
            },
            files: ['content.js']
        }, (injectionResults) => {
            // Check for errors during injection
            if (chrome.runtime.lastError) {
                console.error("Script injection failed: ", chrome.runtime.lastError.message);
                return;
            }

            let success = false;
            let firstResult = injectionResults ? injectionResults[0] : null;
            
            // Check if the content script ran and returned a success status
            if (firstResult && firstResult.result && firstResult.result.status === 'success') {
                success = true;
            }

            // Step 2: Send a message to the content script in ALL frames to run the automation
            // Note: We send the message to all frames because we don't know which frame is the correct one.
            chrome.tabs.sendMessage(tab.id, { action: "runAutomation" }, { frameId: undefined }, (response) => {
                
                // This callback receives the response from the content script (which uses sendResponse)
                if (chrome.runtime.lastError) {
                    // This often happens if the tab is closed or the message fails to deliver to any listening script.
                    console.log("Error sending message to content script: ", chrome.runtime.lastError.message);
                    return;
                }
                
                if (response && response.status === 'success') {
                    console.log("Automation started successfully on page.");
                } else {
                    console.error("Content script reported an error: " + (response ? response.message : "No response from content script."));
                }
            });
        });
    }
});