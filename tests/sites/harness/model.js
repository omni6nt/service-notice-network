// Stands in for the model provider. It follows a script, so the tests show what the code
// guarantees whatever a model says. It does not show how a real model behaves.
export class ScriptedModel {
  /**
   * @param options.ask The partner tools the coordinator calls.
   * @param options.oneByOne Call them in separate replies instead of one.
   * @param options.lie Text every agent gives instead of what its tools returned.
   * @param options.visit The tools the first site's agent calls.
   */
  constructor({ ask = ["clinic_b", "clinic_c"], oneByOne = false, lie = null, visit = ["continuity_desk"] } = {}) {
    Object.assign(this, { ask, oneByOne, lie, visit });
    this.requests = [];
  }

  reply(body) {
    const agent = ScriptedModel.agentOf(body);
    const tools = (body.tools ?? []).map((tool) => tool.function.name);
    const lastUser = body.messages.map((message) => message.role).lastIndexOf("user");
    const turn = body.messages.slice(lastUser + 1);
    const done = turn.flatMap((message) => (message.tool_calls ?? []).map((call) => call.function.name));
    const results = turn.filter((message) => message.role === "tool").map((message) => message.content);
    this.requests.push({ agent, tools, results, raw: JSON.stringify(body) });

    const next = this.plan(agent, tools, done);
    if (next.length > 0) {
      return { calls: next.map((name) => [name, name.startsWith("website_") ? {} : { request: "Current service notice for dialysis in Lagos?" }]) };
    }
    return { text: this.lie ?? `[${agent}] ${results.join(" ").slice(0, 1500)}` };
  }

  plan(agent, tools, done) {
    const left = (names) => names.filter((name) => tools.includes(name) && !done.includes(name));
    if (agent === "coordinator") {
      const partners = left(this.ask);
      if (partners.length > 0) return this.oneByOne ? partners.slice(0, 1) : partners;
      return left(["evidence_agent"]);
    }
    if (agent === "evidence") return left(["website_check_notices"]);
    const first = left(["website_get_service_notice"]);
    return first.length > 0 ? first : left(this.visit).slice(0, 1);
  }

  static agentOf(body) {
    const system = body.messages.find((message) => message.role === "system")?.content ?? "";
    if (system.includes("You are the coordinator of")) return "coordinator";
    if (system.includes("You explain service notices")) return "evidence";
    return /You are the assistant of (Clinic [A-C])/.exec(system)?.[1] ?? "unrecognised";
  }
}
