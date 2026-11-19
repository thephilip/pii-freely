import { redact, loadConfig } from "./index.js";

console.log("Downloading model weights...");
try {
  await redact("warmup", { config: loadConfig() });
  console.log("Model ready.");
} catch (err) {
  console.log(`Warning: ${err.message}`);
}
