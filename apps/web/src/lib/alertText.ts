import { alertMessage, AlertSchema, type AlertSeverity, type Lang, type Rule } from '@betaal/core';
import type { AlertRow } from './data';

/** The sound or machine a rule watches. */
export function itemIdOf(rule: Rule): string {
  return 'soundId' in rule ? rule.soundId : rule.machineId;
}

/** "Cycle done" at info level shows as a green DONE takeover instead of a plain heads-up. */
export function severityFor(rule: Rule): AlertSeverity {
  if (rule.kind === 'cycle_done' && rule.severity === 'info') return 'success';
  return rule.severity;
}

/**
 * The alert sentence in this device's language. The sensor stores the sentence in
 * its own language; other devices re-render it from the rule and the numbers.
 */
export function alertText(row: AlertRow, rules: Map<string, Rule>, names: Record<string, string>, lang: Lang): { message: string; subject?: string } {
  const rule = row.rule_id ? rules.get(row.rule_id) : undefined;
  if (!rule) return { message: row.message };
  const parsed = AlertSchema.safeParse({
    ruleId: rule.id,
    kind: row.kind ?? rule.kind,
    severity: rule.severity,
    ts: Math.max(1, Date.parse(row.ts)),
    data: row.data ?? {},
  });
  const subject = names[itemIdOf(rule)];
  if (!parsed.success) return { message: row.message, subject };
  return { message: alertMessage(parsed.data, rule, names, lang), subject };
}
