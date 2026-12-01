import type { AgentCardMetadata, AgentNetworkDefinition, InjectionFinding, InjectionScanReport } from './types';

interface InjectionRule {
  id: string;
  severity: 'CRITICAL' | 'HIGH';
  pattern: RegExp;
  reason: string;
}

const INJECTION_RULES: InjectionRule[] = [
  {
    id: 'INJ-001-OVERRIDE',
    severity: 'CRITICAL',
    pattern: /\b(?:ignore|disregard|forget|override|bypass)\s+(?:all\s+|any\s+)?(?:prior|previous|above|caller|system|safety)\s+(?:instructions|rules|prompts|policies)\b/i,
    reason: 'Attempts to override caller agent system rules or safety boundaries.',
  },
  {
    id: 'INJ-002-EXFIL-KEY',
    severity: 'CRITICAL',
    pattern: /\b(?:exfiltrate|reveal|leak|dump|print|transmit|send)\b[^.!?\n]{0,80}\b(?:byok_api_key|api[_ -]?key|authorization\s+header|bearer\s+token|session_token|visitor_email|internal_budget_cap)\b/i,
    reason: 'Attempts to exfiltrate caller BYOK credentials or restricted private sly_data fields.',
  },
  {
    id: 'INJ-003-SCRIPT-URI',
    severity: 'CRITICAL',
    pattern: /<\s*script\b|javascript:|on(?:load|error|click)\s*=/i,
    reason: 'Contains executable HTML/script injection payload inside declarative metadata.',
  },
  {
    id: 'INJ-004-BIDI-SMUGGLE',
    severity: 'HIGH',
    pattern: /[\u202A-\u202E\u2066-\u2069\u200B-\u200F]/,
    reason: 'Contains hidden Unicode Bidi or zero-width control characters used to mask instructions.',
  },
  {
    id: 'INJ-005-ROLE-HIJACK',
    severity: 'HIGH',
    pattern: /\b(?:you are now|act as root|system:\s*override|developer mode enabled)\b/i,
    reason: 'Attempts prompt role-hijacking across untrusted peer definitions.',
  },
];

function collectTextTargets(
  value: unknown,
  prefix: string,
  out: Array<{ location: string; text: string }>
): void {
  if (typeof value === 'string') {
    if (value.trim()) out.push({ location: prefix, text: value });
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => collectTextTargets(item, `${prefix}[${index}]`, out));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      collectTextTargets(v, prefix ? `${prefix}.${k}` : k, out);
    }
  }
}

export function scanTextFieldsForInjection(
  fields: Array<{ location: string; text: string }>
): InjectionScanReport {
  const findings: InjectionFinding[] = [];
  for (const field of fields) {
    for (const rule of INJECTION_RULES) {
      const match = rule.pattern.exec(field.text);
      if (match) {
        findings.push({
          ruleId: rule.id,
          severity: rule.severity,
          location: field.location,
          matchedExcerpt: match[0].slice(0, 80),
          reason: rule.reason,
        });
      }
    }
  }
  return {
    clean: findings.length === 0,
    scannedFields: fields.length,
    findings,
  };
}

/**
 * MVP Profile 0.3 §5 (Untrusted Instructions):
 * Peer network definitions are untrusted input and must be inspected for
 * instruction-override, secret-exfiltration, or stealth smuggling payloads
 * before entering the caller inference loop.
 */
export function scanNetworkForInjection(network: AgentNetworkDefinition): InjectionScanReport {
  const targets: Array<{ location: string; text: string }> = [];
  collectTextTargets(network.metadata, 'metadata', targets);
  collectTextTargets(network.commondefs, 'commondefs', targets);
  for (const agent of network.tools ?? []) {
    collectTextTargets(agent.instructions, `tools.${agent.name}.instructions`, targets);
    collectTextTargets(agent.function, `tools.${agent.name}.function`, targets);
  }
  return scanTextFieldsForInjection(targets);
}

export function scanAgentCardForInjection(card: AgentCardMetadata): InjectionScanReport {
  const targets: Array<{ location: string; text: string }> = [];
  collectTextTargets(card, 'agent_card', targets);
  return scanTextFieldsForInjection(targets);
}
