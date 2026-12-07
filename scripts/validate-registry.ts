import { validateRegistry } from "./registry-rules";

const registry: unknown = await Bun.file("registry.json").json();
const errors = validateRegistry(registry);

if (errors.length > 0) {
    console.error(errors.map((error) => `- ${error}`).join("\n"));
    process.exit(1);
}

console.log("registry.json is valid.");
