'use strict';

// Helpers for the host's collapsible music-source settings.
// Always reopen after actions that may rerender the source panel.
async function openSourceSettings(page) {
  const details = page.locator('#sp details.source-settings');
  await details.waitFor({ state: 'attached' });
  // A working source lives in the Music tab; setup that is still needed sits above the tabs.
  if (await details.evaluate((el) => !!el.closest('#tab-music'))) await page.click('#tabbtn-music');
  if (!(await details.evaluate((el) => el.open))) {
    await details.locator(':scope > summary').click();
  }
  return details;
}

// The panel can rerender (and close) between opening it and the click, which a busy CI machine makes more likely, so a
// short click is tried again after reopening rather than waiting out one long timeout on a button that is now hidden.
async function chooseSource(page, id, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    await openSourceSettings(page);
    try { await page.click('#sp [data-src="' + id + '"]', { timeout: 2000 }); return; } catch (e) {
      if (Date.now() > deadline) throw e;
    }
  }
}

module.exports = { openSourceSettings, chooseSource };
