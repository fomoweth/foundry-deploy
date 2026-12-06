/**
 * @typedef {object} Chain
 * @property {number} chainId
 * @property {string} name
 * @property {string} slug
 * @property {boolean} isTestnet
 * @property {Currency} nativeCurrency
 * @property {string[]} rpc
 * @property {Explorer[]} explorers
 */

/**
 * @typedef {object} ChainlistEntry
 * @property {number} chainId
 * @property {number} [networkId]
 * @property {string} name
 * @property {string} [title]
 * @property {string} shortName
 * @property {string} [chainSlug]
 * @property {string} [icon]
 * @property {string} [chain]
 * @property {Currency} nativeCurrency
 * @property {string[]} [faucets]
 * @property {{ url: string; tracking?: string; }[]} rpc
 * @property {{ registry: string; }} [ens]
 * @property {{ name: string; url: string; icon?: string; standard?: string; }[]} [explorers]
 * @property {{ name: string; }[]} [features]
 * @property {string} [infoURL]
 * @property {{ type: string; chain: string; bridges: { url: string; }[]; }} [parent]
 * @property {number} [slip44]
 * @property {number} [tvl]
 * @property {string[]} [redFlags]
 * @property {string} [status]
 * @property {boolean} isTestnet
 */

/**
 * @typedef {object} EtherscanEntry
 * @property {string} chainid
 * @property {string} chainname
 * @property {string} blockexplorer
 * @property {string} apiurl
 * @property {0|1|2} status
 * @property {string} comment
 */

/**
 * @typedef {object} BlockscoutEntry
 * @property {string} name
 * @property {string} description
 * @property {string | string[]} ecosystem
 * @property {{ hostedBy: string; url: string; }[]} explorers
 * @property {string} instance_url_from_config
 * @property {string} native_currency
 * @property {string} website
 * @property {string} logo
 * @property {1|2|3} layer
 * @property {string | null} rollupType
 * @property {boolean} isTestnet
 */

/**
 * @typedef {object} Currency
 * @property {string} name
 * @property {string} symbol
 * @property {number} decimals
 */

/**
 * @typedef {object} Explorer
 * @property {Platform} platform
 * @property {string} url
 * @property {string} apiUrl
 */

/** @typedef {"etherscan" | "blockscout" | "routescan" | "custom"} Platform */

const CHAINLIST_API_URL = "https://chainlist.org/rpcs.json";

const ETHERSCAN_API_CHAINLIST_URL = "https://api.etherscan.io/v2/chainlist";

const BLOCKSCOUT_API_CHAINLIST_URL = "https://api.blockscout.com/api/json/config";

const REQUEST_TIMEOUT = 30_000;

const RPC_FILTER_PATTERN = /^https?:\/\/(?!.*(?:alchemy|infura|thirdweb|\{[^}]*\}|<[^>]*>))\S+$/i;

const DRPC_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.drpc\.org\/?$/i;

const ANKR_URL_PATTERN = /^https:\/\/rpc\.ankr\.com\/[\w-]+\/?$/i;

/** @param {unknown} value @returns {value is string | number}  */
export function isChainId(value) {
  return /^[1-9][0-9]*$/.test(String(value)) && Number.isSafeInteger(Number(value));
}

/** @param {string | number} value @returns {number}  */
export function resolveChainId(value) {
  if (!isChainId(value)) throw new Error(`invalid EIP-155 chain ID: ${value}`);
  return Number(value);
}

/**
 * @param {Record<string, Chain>} [overrides]
 * @returns {Promise<Record<string, Chain>>}
 */
export async function fetchChains(overrides = {}) {
  const [chainlist, { result: etherscan }, { chains: blockscout }] = await Promise.all([
    /** @type {Promise<ChainlistEntry[]>} */ (fetchJson(CHAINLIST_API_URL)),
    /** @type {Promise<{ result: EtherscanEntry[]; }>} */ (fetchJson(ETHERSCAN_API_CHAINLIST_URL)),
    /** @type {Promise<{ chains: Record<string, string>; }>} */ (fetchJson(BLOCKSCOUT_API_CHAINLIST_URL)),
  ]);

  if (!Array.isArray(chainlist) || !Array.isArray(etherscan) || !isObject(blockscout)) {
    throw new Error("invalid chain registry response");
  }

  if (chainlist.length === 0 || etherscan.length === 0 || Object.keys(blockscout).length === 0) {
    throw new Error("received an empty chains registry");
  }

  const etherscanUrls = new Set(
    etherscan.reduce(
      (acc, { blockexplorer: url, status }) => (status === 1 ? acc.concat(normalizeUrl(url)) : acc),
      /** @type {string[]} */ ([]),
    ),
  );

  const blockscoutUrls = new Set(Object.values(blockscout).map(normalizeUrl));

  /** @type {Record<string, Chain>} */
  const chains = {};

  for (const entry of chainlist) {
    if (entry.status === "deprecated" || (Array.isArray(entry.redFlags) && entry.redFlags.length > 0)) continue;

    if (!isChainId(entry.chainId)) throw new Error(`malformed chain ID: ${entry.chainId}`);

    if (Object.hasOwn(chains, entry.chainId)) throw new Error(`duplicate chain ID: ${entry.chainId}`);

    if (Object.hasOwn(overrides, entry.chainId)) {
      chains[entry.chainId] = overrides[entry.chainId];
      continue;
    }

    if (
      typeof entry.name !== "string" ||
      typeof entry.shortName !== "string" ||
      typeof entry.isTestnet !== "boolean" ||
      !Array.isArray(entry.rpc)
    ) {
      throw new Error(`malformed chainlist entry for chain ${entry.chainId}`);
    }

    if (
      typeof entry.nativeCurrency.name !== "string" ||
      typeof entry.nativeCurrency.symbol !== "string" ||
      !Number.isInteger(entry.nativeCurrency.decimals)
    ) {
      throw new Error(`malformed native currency for chain ${entry.chainId}`);
    }

    chains[entry.chainId] = {
      chainId: entry.chainId,
      name: entry.name,
      slug: entry.chainSlug || slugify(entry.name),
      shortName: entry.shortName.toLowerCase(),
      isTestnet: entry.isTestnet,
      nativeCurrency: entry.nativeCurrency,
      rpc: resolveRpcUrls(entry.rpc),
      explorers: resolveExplorers(entry, etherscanUrls, blockscoutUrls),
    };
  }

  if (Object.keys(chains).length === 0) {
    throw new Error("failed to resolve any chain configurations.");
  }

  return chains;
}

/**
 * Fetches and parses a JSON resource.
 *
 * @template T
 * @param {string} url
 * @returns {Promise<T>}
 */
async function fetchJson(url) {
  const res = await fetch(url, {
    method: "GET",
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    redirect: "error",
  });

  if (!res.ok) throw new Error(`failed to fetch ${url}: ${res.status} ${res.statusText}`);

  return /** @type {T} */ (await res.json());
}

/**
 * Resolves public RPC URLs in provider-priority order.
 *
 * @param {ChainlistEntry["rpc"]} rpc
 * @returns {string[]}
 */
function resolveRpcUrls(rpc) {
  const priority = (/** @type {string} */ url) => (DRPC_URL_PATTERN.test(url) ? 0 : ANKR_URL_PATTERN.test(url) ? 1 : 2);

  /** @type {string[][]} */
  const buckets = [[], [], []];

  for (const { url, tracking } of rpc) {
    if ((!tracking || tracking === "none") && RPC_FILTER_PATTERN.test(url)) buckets[priority(url)].push(url);
  }

  return buckets.flat();
}

/**
 * @param {ChainlistEntry} chain
 * @param {Set<string>} etherscanUrls
 * @param {Set<string>} blockscoutUrls
 */
function resolveExplorers({ chainId, isTestnet, explorers = [] }, etherscanUrls, blockscoutUrls) {
  /** @type {Explorer[]} */
  const buckets = [];

  for (const entry of explorers) {
    const url = normalizeUrl(entry.url);
    if (!/^https:\/\//.test(url)) continue;

    if (etherscanUrls.has(url)) {
      buckets.push({
        platform: "etherscan",
        url,
        apiUrl: `https://api.etherscan.io/v2/api?chainid=${chainId}`,
      });
    }

    if (blockscoutUrls.has(url)) {
      buckets.push({
        platform: "blockscout",
        url,
        apiUrl: `https://api.blockscout.com/v2/api?chain_id=${chainId}`,
      });
    }

    if (entry.name.toLowerCase() === "routescan") {
      buckets.push({
        platform: "routescan",
        url,
        apiUrl: `https://api.routescan.io/v2/network/${isTestnet ? "testnet" : "mainnet"}/evm/${chainId}/etherscan/api`,
      });
    }
  }

  return buckets;
}

/**
 * @param {string} value
 * @returns {string}
 */
function slugify(value) {
  return value
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1-$2")
    .replace(/[-_@# ]/g, "-")
    .replace(/\s/g, "")
    .toLowerCase();
}

/**
 * Normalizes an explorer website URL for comparison.
 *
 * @param {string} value
 * @returns {string}
 */
function normalizeUrl(value) {
  return value.replace(/\/+$/, "");
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}
