// Entry point `game-core/ai`: what a client needs to plan for a Squad. The inner parts of the AI (roles, weights, the
// imagined worlds) stay in `ai.ts`, where its own tests reach them.

export { AiStyle, aiStyleFor } from "./ai/style";
export { planSquad } from "./ai/planner";
