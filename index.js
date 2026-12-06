#!/usr/bin/env node

/** @param {string[]} argv */
async function main(argv) {
  console.log(argv);
}

main(process.argv).catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exit(1);
});
