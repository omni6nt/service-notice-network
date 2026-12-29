// Uses a site as a visitor would: enter a key, send a message, answer each consent card.
export const TEST_KEY = "otk_test_not_a_real_key";

export async function openSite(chrome, url) {
  const page = await chrome.open(url);
  const ready = () =>
    !window.__beforeKey && document.querySelector("#assistant-status")?.textContent === "The assistant is ready.";
  await page.until(ready, "the assistant");
  await page.run((key) => {
    window.__beforeKey = true;
    for (const details of document.querySelectorAll("details")) details.open = true;
    document.querySelector("#ns-key").value = key;
    document.querySelector("#ns-key").dispatchEvent(new Event("input", { bubbles: true }));
    document.querySelector("#ns-apply").click();
  }, TEST_KEY);
  // Saving a key reloads the page, so wait for the new page, not the old one.
  await page.until(ready, "the page to reload with the key");
  return page;
}

/**
 * Send one message and answer its consent cards.
 *
 * @param options.answer (host) => "allow" | "decline"
 * @param options.onCard Called with each host before its card is answered.
 */
export async function ask(page, message, { answer = () => "allow", onCard = () => {} } = {}) {
  await page.run((text) => {
    // Wrap once, to know when a turn has ended and what it kept.
    const { engine } = window.__nsweb;
    if (!engine.__watched) {
      engine.__watched = true;
      const runTurn = engine.runTurn.bind(engine);
      engine.runTurn = async (...args) => {
        window.__turn = null;
        try {
          const result = await runTurn(...args);
          window.__turn = { text: result.text, privateData: result.privateData };
          return result;
        } catch (error) {
          window.__turn = { error: String(error) };
          throw error;
        }
      };
    }
    window.__turn = null;
    const input = document.querySelector("#ns-input");
    input.value = text;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true, cancelable: true }));
  }, message);

  const cards = [];
  for (;;) {
    const state = await page.until(() => {
      if (window.__turn) return { turn: window.__turn };
      const card = document.querySelector('.ns-consent button[data-d="allow"]')?.closest(".ns-consent");
      return card
        ? { host: card.querySelector(".ns-consent-sub").textContent.split(" ")[0], text: card.innerText }
        : null;
    }, "a consent card or the end of the turn");
    if (state.turn) {
      return { ...state.turn, cards };
    }
    cards.push(state.host);
    await onCard(state.host);
    await page.run((decision) => document.querySelector(`.ns-consent button[data-d="${decision}"]`).click(), answer(state.host));
  }
}

/** The private fields the page's engine holds, as the visitor's page would read them. */
export const privateFields = (page) => page.run(() => window.__nsweb.engine.slyData);

/** The checked result for each clinic, by id. */
export async function checkedNotices(page) {
  const { checked_notices: checked } = await privateFields(page);
  return Object.fromEntries((checked?.clinics ?? []).map((clinic) => [clinic.id, clinic]));
}
