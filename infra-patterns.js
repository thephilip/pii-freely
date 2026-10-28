const PATTERNS = {
  ARN: {
    regex: /\barn:aws[a-z-]*:[a-z0-9-]+:\w*:\d{0,12}:[a-zA-Z0-9:/._+-]+\b/g,
    label: "ARN",
  },
  CLUSTER_ID: {
    regex: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    label: "CLUSTER_ID",
  },
  AWS_ACCOUNT_ID: {
    regex: /\b\d{12}\b/g,
    label: "AWS_ACCOUNT_ID",
    validate: (match, context, index) => {
      const before = context.slice(Math.max(0, index - 40), index);
      return /account|aws|arn/i.test(before);
    },
  },
  PUBLIC_IPV4: {
    regex: /\b(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]?\d)\b/g,
    label: "PUBLIC_IPV4",
    validate: (match) => {
      if (match.startsWith("10.") || match.startsWith("192.168.") || match.startsWith("127.")) return false;
      if (match.startsWith("172.")) {
        const second = parseInt(match.split(".")[1], 10);
        if (second >= 16 && second <= 31) return false;
      }
      return true;
    },
  },
  PUBLIC_IPV6: {
    regex: /\b(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}\b|\b(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:::(?:[0-9a-fA-F]{1,4}:){0,5}[0-9a-fA-F]{1,4})\b/g,
    label: "PUBLIC_IPV6",
    validate: (match) => !match.startsWith("fe80") && !match.startsWith("::1") && match !== "::",
  },
  S3_BUCKET: {
    regex: /\bs3:\/\/[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]\b/gi,
    label: "S3_BUCKET",
  },
  OAUTH_TOKEN: {
    regex: /\bsha256~[A-Za-z0-9_-]{20,}\b/g,
    label: "OAUTH_TOKEN",
  },
  SUBSCRIPTION_ID: {
    regex: /\b[0-9a-zA-Z]{24,28}\b/g,
    label: "SUBSCRIPTION_ID",
    validate: (match, context, index) => {
      const before = context.slice(Math.max(0, index - 40), index);
      return /subscription|sub.?id|org.?id/i.test(before);
    },
  },
  PEM_BLOCK: {
    regex: /-----BEGIN [A-Z0-9 ]+-----[\s\S]*?-----END [A-Z0-9 ]+-----/g,
    label: "PEM_BLOCK",
  },
  BASE64_DATA: {
    regex: /[A-Za-z0-9+/]{40,}={0,2}/g,
    label: "BASE64_DATA",
    validate: (match, context, index) => {
      const before = context.slice(Math.max(0, index - 80), index);
      return /base64|data|certificate|tls\.crt|tls\.key|ca\.crt|ca-bundle|secret|token|credential|-----BEGIN/i.test(before);
    },
  },
};

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// Hostnames at or under any of the configured domains.
function fqdnPattern(hostDomains) {
  const domains = hostDomains.map(escapeRegex).join("|");
  return {
    regex: new RegExp(`\\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\\.)*(?:${domains})\\b`, "gi"),
    label: "FQDN",
  };
}

const EMPTY_FIELD_VALUES = new Set(["n/a", "na", "none", "null", "unknown", "-"]);

// Values of labeled fields ("Contact: Jane Doe (jane@example.com)"), mapped to a
// placeholder label by `fields`, e.g. { "Contact": "PERSON" }. A value runs to the
// end of the line or an opening parenthesis. Every other whole-word mention of a
// found value is matched too, so a name in the header is also caught in the prose.
export function findFieldMatches(text, fields = {}) {
  const values = new Map();
  const matches = [];

  for (const [field, label] of Object.entries(fields)) {
    const re = new RegExp(`^[ \\t]*${escapeRegex(field)}[ \\t]*:[ \\t]*([^\\n(]*[^\\s(])`, "gim");
    let m;
    while ((m = re.exec(text)) !== null) {
      const value = m[1];
      if (EMPTY_FIELD_VALUES.has(value.toLowerCase())) continue;
      if (!values.has(value)) values.set(value, label);
    }
  }

  for (const [value, label] of values) {
    const re = new RegExp(`(?<![\\w])${escapeRegex(value)}(?![\\w])`, "g");
    let m;
    while ((m = re.exec(text)) !== null) {
      matches.push({ label, original: value, start: m.index, end: m.index + value.length });
    }
  }

  return matches;
}

// Every match of every enabled pattern, as spans over the original text.
// Matches may overlap; the caller decides which span wins.
export function findInfraMatches(text, enabledCategories, { hostDomains = [] } = {}) {
  const matches = [];
  const patterns = { ...PATTERNS };
  if (hostDomains.length > 0) patterns.FQDN = fqdnPattern(hostDomains);

  for (const [key, pattern] of Object.entries(patterns)) {
    if (!enabledCategories[key]) continue;

    const re = new RegExp(pattern.regex.source, pattern.regex.flags);
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m[0].length === 0) {
        re.lastIndex++;
        continue;
      }
      if (pattern.validate && !pattern.validate(m[0], text, m.index)) continue;
      matches.push({ label: pattern.label, original: m[0], start: m.index, end: m.index + m[0].length });
    }
  }

  return matches;
}
