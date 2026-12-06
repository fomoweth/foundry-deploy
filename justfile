# Update the bundled chain configuration.
fetch-chains:
    #!/usr/bin/env bash
    set -euo pipefail
    tmp="$(mktemp chains.json.tmp)"
    trap 'rm -f "$tmp"' EXIT
    node --input-type=module - "$tmp" << "JS"
    import { readFileSync, writeFileSync } from "node:fs";
    import { fetchChains } from "./src/chains.js";
    const overrides = JSON.parse(readFileSync("chains-overrides.json", "utf8"));
    const chains = await fetchChains(overrides);
    writeFileSync(process.argv[2], JSON.stringify(chains, null, 2) + "\n");
    JS
    mv "$tmp" chains.json
    echo "Updated chains.json"