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

function parseJson(text) {
  const trimmed = text.trim();
  if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

// String values in a JSON document whose key path ends with `path` (an array of
// keys). Array indices are not part of the key path, so "Contact.Name.value"
// matches data.cases.edges[3].node.Contact.Name.value.
function jsonPathValues(node, path, keys = [], out = []) {
  if (Array.isArray(node)) {
    for (const item of node) jsonPathValues(item, path, keys, out);
  } else if (node !== null && typeof node === "object") {
    for (const [key, child] of Object.entries(node)) jsonPathValues(child, path, [...keys, key], out);
  } else if (typeof node === "string" && keys.length >= path.length &&
             path.every((key, i) => key === keys[keys.length - path.length + i])) {
    out.push(node.trim());
  }
  return out;
}

// Values of labeled fields ("Contact: Jane Doe (jane@example.com)"), mapped to a
// placeholder label by `fields`, e.g. { "Contact": "PERSON" }. A value runs to the
// end of the line or an opening parenthesis. A key containing a dot is a JSON key
// path instead, e.g. { "Contact.Name.value": "PERSON" }, used when the text is a
// JSON document. Every other whole-word mention of a found value is matched too, so
// a name in the header is also caught in the prose.
export function findFieldMatches(text, fields = {}) {
  const values = new Map();
  const matches = [];
  const addValue = (value, label) => {
    if (!value || EMPTY_FIELD_VALUES.has(value.toLowerCase())) return;
    if (!values.has(value)) values.set(value, label);
  };

  let json;
  for (const [field, label] of Object.entries(fields)) {
    if (field.includes(".")) {
      json ??= parseJson(text) ?? null;
      if (json !== null) {
        for (const value of jsonPathValues(json, field.split("."))) addValue(value, label);
      }
      continue;
    }
    const re = new RegExp(`^[ \\t]*${escapeRegex(field)}[ \\t]*:[ \\t]*([^\\n(]*[^\\s(])`, "gim");
    let m;
    while ((m = re.exec(text)) !== null) addValue(m[1], label);
  }

  for (const [value, label] of values) {
    // In JSON text a value may appear escaped ("O\"Brien"); look for both forms.
    const escaped = JSON.stringify(value).slice(1, -1);
    for (const form of new Set([value, escaped])) {
      const re = new RegExp(`(?<![\\w])${escapeRegex(form)}(?![\\w])`, "g");
      let m;
      while ((m = re.exec(text)) !== null) {
        matches.push({ label, original: form, start: m.index, end: m.index + form.length });
      }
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
