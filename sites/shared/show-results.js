// A plain list of checked results. Text only, and each clinic is named by its web address,
// because a clinic writes its own name and could put anything in it.
const REASONS = {
  expired: "its last statement has expired",
  not_yet_effective: "its statement has not started yet",
  invalid: "its notice breaks the format's rules",
  missing: "it has no readable notice",
  not_contacted: "it was not contacted for this message",
  no_result: "no result came back",
};

export function showResults(element, { phase, results }) {
  const status = document.createElement("p");
  status.textContent = {
    none: "",
    checking: "Checking for this message…",
    done: results.length > 0
      ? "Checked for your latest message, against each clinic's own published notice:"
      : "No clinic was checked for your latest message.",
  }[phase];
  const list = document.createElement("ul");
  for (const result of results) {
    const item = document.createElement("li");
    item.dataset.host = result.host;
    item.dataset.status = result.effectiveStatus;
    item.dataset.reason = result.reason;
    item.textContent = describe(result);
    list.append(item);
  }
  element.replaceChildren(status, ...(results.length > 0 ? [list] : []));
}

function describe({ host, effectiveStatus, reason, accepting, label, expiresAt, differs }) {
  const parts = [];
  if (effectiveStatus === "unknown") {
    parts.push(`${host}: unknown, because ${REASONS[reason] ?? "it could not be checked"}.`);
  } else {
    parts.push(`${host}: states "${effectiveStatus}" until ${expiresAt}.`);
    if (effectiveStatus !== "stopped") {
      // The unit is the clinic's own text, so keep it short.
      parts.push(accepting ? `It states ${accepting.count} ${accepting.unit.trim().slice(0, 24)}.` : "Places not stated.");
    }
  }
  if (differs) parts.push("The coordinator reported something different.");
  if (label) parts.push(label);
  return parts.join(" ");
}
