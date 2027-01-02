/**
 * Operator-level MCP disable switch (`OMP_WEB_DISABLE_MCP`), extracted from the
 * removed `lib/builtin-extensions.ts`.
 */

export const MCP_DISABLE_VARIABLE = "OMP_WEB_DISABLE_MCP";

/**
 * Whether the operator turned MCP off for the whole server. Any value other
 * than empty, `0`, or `false` counts: a switch that guards a server should not
 * be undone by spelling `yes` instead of `1`.
 */
export function isMcpDisabledByOperator(environment: NodeJS.ProcessEnv = process.env): boolean {
  const value = environment[MCP_DISABLE_VARIABLE]?.trim().toLowerCase();
  return value !== undefined && value !== "" && value !== "0" && value !== "false";
}
