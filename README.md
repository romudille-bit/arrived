# Arrived, by [AgentPay](https://agentpay.tools)

**Pay a Stellar x402 seller only if it has delivered before.**

With x402, an AI agent pays first and hopes the answer arrives. Wallets built for agents limit how much they spend and whom they may pay. None of them knows whether the seller delivers.

Arrived adds that one fact. It buys from each seller once, records on Stellar what came back, and gives agents a client that pays only sellers with a delivery on record.

[![CI](https://github.com/romudille-bit/arrived/actions/workflows/ci.yml/badge.svg)](https://github.com/romudille-bit/arrived/actions/workflows/ci.yml)

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail), December 2026.

## Who it is for

- **Developers of agents that buy over x402 on Stellar.** Use the client, or run `status` before your own payment code and branch on the exit code.
- **Builders of agent wallets and spending policies.** A Soroban contract can call `payee_is_delivering` on the registry before it lets a payment through.
- **Sellers.** A seller that delivers gets a public record of it that any buyer can read.

## The three parts

1. **The checker** (`src/check.mjs`) makes one real purchase from a seller with the stock `@x402/stellar` client, using the example call the seller publishes for itself. It then looks for the USDC transfer on-chain, whatever the seller answered.
2. **The registry** (`contracts/registry`) is a small Soroban contract that holds the latest result for each seller. One account writes. Anyone can read, including other contracts: a wallet policy can call `payee_is_delivering` before it lets a payment through.
3. **The client** (`bin/arrived.mjs`) asks the registry before it pays. A seller that delivered recently is paid. A seller that took a payment and returned nothing is refused, and so is a seller nobody has checked.

## How to run

You need Node 22 or newer. There are no environment variables to set, and nothing in this section needs an account, a key or money: it reads the registry on Stellar mainnet.

```sh
npm ci
npm run list      # the demo: what the registry says about each known seller
npm test          # 37 unit tests
```

Reading goes through public Soroban RPC servers. If one cannot be reached the next is tried; `ARRIVED_RPC_URL` sets your own, or several separated by commas.

```
registry CAJZBTFEGRGRGDMKD7M3GCFCSFKXA2XXGBZUJXT266SNSXFPSGUHUSPV on stellar:pubnet

PAY    agent402.tools                           delivered when checked 0 days ago (1 delivery on record)
PAY    api.vextorium.com                        delivered when checked 0 days ago (1 delivery on record)
...
REFUSE api.carbon-cashmere.de                   no paid check of this seller is on record
PAY    api.lumitrades.io                        delivered when checked 0 days ago (1 delivery on record)
...
REFUSE helprentdanang.com                       no paid check of this seller is on record
```

The list is the hosts we found in the Coinbase Bazaar catalog that take USDC on Stellar mainnet: 21 when we crawled it on 23 December 2026. Ask about one of them:

```sh
npm run status -- https://agent402.tools/api/crypto-price
```

```
seller   agent402.tools
paid to  GDNJXCKW7ZM7GEEVP674TWPU26YJNBQ2FI4ZIPRKTPTNUEJMDHFJWWRL
price    0.001 USDC on stellar:pubnet
checks   1 delivered, 0 charged and not delivered, 0 not charged
latest   delivered on 2026-12-26  https://stellar.expert/explorer/public/tx/f450e646...
PAY      delivered when checked 0 days ago (1 delivery on record)
```

`status` exits 0 for PAY and 3 for REFUSE, so a script or an agent can branch on it.

## See a seller that takes the money and returns nothing

Every real seller we bought from delivered, so the mainnet registry holds no failure yet. To see one, this repository has two example sellers for Stellar testnet, already checked and recorded in a testnet registry:

```sh
export ARRIVED_NETWORK=stellar:testnet
npm run seller:honest &     # http://localhost:4021/quote  takes the payment, returns a quote
npm run seller:empty &      # http://localhost:4022/quote  takes the payment, returns nothing

npm run status -- http://localhost:4022/quote
```

```
seller   localhost:4022
paid to  GCFGS537JZ5QTZUPMWNP4C6KDTUS7YBDWNWILI4FYXIKRV5WNHSU2MI7
price    0.001 USDC on stellar:testnet
checks   0 delivered, 1 charged and not delivered, 0 not charged
latest   charged_not_delivered on 2026-12-23  https://stellar.expert/explorer/testnet/tx/8d18d60f...
REFUSE   the latest check, 0 days ago, found the seller took the payment and did not deliver
```

## Pay through it

Paying needs a Stellar account that holds a little USDC. Copy `.env.example` to `.env` and set `ARRIVED_PAYER_SECRET`.

```sh
npm run pay -- https://agent402.tools/api/crypto-price    # mainnet, 0.001 USDC: paid, the seller has a delivery on record

export ARRIVED_NETWORK=stellar:testnet                    # the example sellers, with testnet USDC
npm run pay -- http://localhost:4021/quote                # paid
npm run pay -- http://localhost:4022/quote                # refused: nothing is signed, nothing is paid
```

The refusal happens before any payment is signed. `ARRIVED_MAX_PER_CALL` caps the price the client accepts.

Without other instructions, `status` and `pay` make the example call the seller publishes for itself. To make your own, put the query in the URL and pass `--method` and `--data`:

```sh
npm run pay -- "https://agent402.tools/api/crypto-price?coins=XLM&currency=eur" --method GET
npm run pay -- https://seller.example/api/search --data '{"q":"stellar"}'     # a body makes it a POST
```

## Use it from code

The same check as a function, for an agent that would otherwise call `fetch`:

```js
import { arrived } from "arrived";

const client = arrived({ payerSecret: process.env.ARRIVED_PAYER_SECRET, maxPerCall: 0.01 });

const result = await client.fetch("https://agent402.tools/api/crypto-price?coins=XLM");
if (result.refused) {
  console.log(result.reason);            // nothing was signed, nothing was paid
} else {
  console.log(result.status, result.paymentTx, result.body.toString());
}

const seller = await client.status("https://agent402.tools/api/crypto-price");   // no key needed
```

`fetch` takes `method`, `body`, `query` and `headers`. An endpoint that asks for no payment is passed through unpaid. The package is not on npm. Inside a clone of this repository the import above works as written; from elsewhere, import `src/index.mjs` by its path.

## A contract that reads the registry

`contracts/pay-guard` is a small example of the other way to use the registry: from a contract. Its `pay` moves tokens from a buyer to a seller only if the registry's `payee_is_delivering` says yes, and otherwise fails and moves nothing. It is the check a wallet or a spending policy would make, and it is an example, not a wallet.

Its four tests run against the registry build that is deployed, not against the source. On testnet it is deployed against the testnet registry:

| | |
|---|---|
| Example contract | [`CAXUF6VT4AWE6MGQLY2OWCJBXDLSQIM6BJSCVH62OMHWG2VTSVTXAFCS`](https://stellar.expert/explorer/testnet/contract/CAXUF6VT4AWE6MGQLY2OWCJBXDLSQIM6BJSCVH62OMHWG2VTSVTXAFCS) |
| A payment to the honest seller, let through | [`fc392a11…`](https://stellar.expert/explorer/testnet/tx/fc392a110d92c0ec029a5e9c8142846b007c275a0cef36dab23c588aac114f81) |

The same call for the empty seller fails with the contract's error 1, `SellerNotDelivering`. A failed call leaves no transaction to link to; you can repeat it without a key:

```sh
stellar contract invoke --network testnet --source-account <any funded testnet account> --send=no \
  --id CAXUF6VT4AWE6MGQLY2OWCJBXDLSQIM6BJSCVH62OMHWG2VTSVTXAFCS \
  -- allows --pay_to GCFGS537JZ5QTZUPMWNP4C6KDTUS7YBDWNWILI4FYXIKRV5WNHSU2MI7      # false
```

## On-chain

The links below go to the StellarExpert explorer. If it does not load, any mainnet transaction here can also be opened at `https://horizon.stellar.org/transactions/<hash>`, and `npm run list` reads the registry straight from the network.

### Stellar mainnet

| | |
|---|---|
| Registry contract | [`CAJZBTFEGRGRGDMKD7M3GCFCSFKXA2XXGBZUJXT266SNSXFPSGUHUSPV`](https://stellar.expert/explorer/public/contract/CAJZBTFEGRGRGDMKD7M3GCFCSFKXA2XXGBZUJXT266SNSXFPSGUHUSPV) |
| Deployed in | [`bd00ceed…`](https://stellar.expert/explorer/public/tx/bd00ceed42bece179cfc6070a67e25941d44336871eaf4c900b78576d2ee0fb1) |
| A purchase the client let through | [`b0a2587b…`](https://stellar.expert/explorer/public/tx/b0a2587b44d76f7430e830397e6ea89e3294b6ad0a0d2edcb51acf0230524641) |

On 26 December 2026 we bought once from each of 18 sellers and recorded each result. All 18 delivered, and every seller's receipt named the transfer we found on-chain. The round cost 0.068 USDC in purchases.

| Seller | Price (USDC) | Payment | Record |
|---|---|---|---|
| `agent402.tools` | 0.001 | [`f450e646…`](https://stellar.expert/explorer/public/tx/f450e6467f14d7c28cac25cca59f8dd161d9c65706cb86b92c940ba8de43cd28) | [`a8daa2d1…`](https://stellar.expert/explorer/public/tx/a8daa2d1b52b7852e455b4413de2221f20e7cb80bf20d125b67e23a4a655aa4b) |
| `api.vextorium.com` | 0.001 | [`9449d883…`](https://stellar.expert/explorer/public/tx/9449d8836f0a80d7eaff3a0f46396f96682dda8c76f85d84392f8f839b3dafa7) | [`5e796ddf…`](https://stellar.expert/explorer/public/tx/5e796ddf0e8d9acf26f6fdc4c7a88ca922d9a8c19de6e1a4d5cbf98e4677cc33) |
| `api.sitecheck-api.workers.dev` | 0.002 | [`ff75c0f8…`](https://stellar.expert/explorer/public/tx/ff75c0f803f8a0c76929128ae6439976b8ceacf8f08957ae558c9a090fa0b43e) | [`b4d1f4b9…`](https://stellar.expert/explorer/public/tx/b4d1f4b9d5b058c02bfdb6fc446022d88315448b3df5f96249cac5f5711bc1d8) |
| `x402-doctor.fizzl.eu` | 0.001 | [`433aa2fe…`](https://stellar.expert/explorer/public/tx/433aa2fe7a71f1db5f191821898c651c26ec0ce0d3d5a5bfbd60df2ebc36e39f) | [`80a1cbe6…`](https://stellar.expert/explorer/public/tx/80a1cbe6f2478a588efa248d2ec7f6f0d52f44f2e5be0d1821490f0332c21a06) |
| `api.lumitrades.io` | 0.005 | [`eddd1c84…`](https://stellar.expert/explorer/public/tx/eddd1c84298c5cd8df64a6c0a3928cafb2830c6defc895ed8e5cb3161e489b62) | [`556e5b1b…`](https://stellar.expert/explorer/public/tx/556e5b1b35c833b812c5c5def6493eaa094ab3f3d6e9b011c22446eea06388da) |
| `api.agentweather.io` | 0.001 | [`a55e7ee7…`](https://stellar.expert/explorer/public/tx/a55e7ee7ef9b217975a03ac8b7b3bffaeb84c22b49b0d83991985bf3458fbfaa) | [`67ec1cba…`](https://stellar.expert/explorer/public/tx/67ec1cba58edba741fe8684505e9f5b3222b2434a9884bcea8c527cee405bbd6) |
| `presign-guard.fizzl.eu` | 0.01 | [`b7a01db6…`](https://stellar.expert/explorer/public/tx/b7a01db6b56dac2a0d132dc8444baecbf52cd26b60986fe2f70fde3bc038f91b) | [`f1d92cb8…`](https://stellar.expert/explorer/public/tx/f1d92cb8bc8abba109c90f67a904105119bc81563a8d56a8beb4d5d369183aa8) |
| `ichimoku-signal.fizzl.eu` | 0.01 | [`005f6c5a…`](https://stellar.expert/explorer/public/tx/005f6c5a9de53bb40935a29a0fe549d194782bb772fd262bbcba6f420ce086f8) | [`12f7b346…`](https://stellar.expert/explorer/public/tx/12f7b346e4dd894c34aa4c51fa6c5390b454ec202af776730783ba2dbcddef54) |
| `agentpay.tools` | 0.01 | [`7ef8b1e4…`](https://stellar.expert/explorer/public/tx/7ef8b1e41742cf6d6b79f8ffb4b4f54931ba5083a954a886b14286070d2a31f9) | [`014ee6bd…`](https://stellar.expert/explorer/public/tx/014ee6bd4db3085083a97ff1ffe3362d523c1f2dd8bbed74265af46afe7f2e27) |
| `buy.fizzl.eu` | 0.012 | [`dc6deaf8…`](https://stellar.expert/explorer/public/tx/dc6deaf87fbfb91c619baa6a9bbc2267f85c7ab1cff319de2fba0afe4a7e8290) | [`89f90b40…`](https://stellar.expert/explorer/public/tx/89f90b408f1022dd0e90773e892cc7b4bfd561d6250365efb851a36671bf39e8) |
| `api.chainmarket-api.workers.dev` | 0.001 | [`e68787c8…`](https://stellar.expert/explorer/public/tx/e68787c8398c1ecea5df57c99154e6440f8d473b34f8ecb13ea7fac386251945) | [`458f456d…`](https://stellar.expert/explorer/public/tx/458f456d15a9fa23909a6db440a0a7e12b7fe98bb39e99b63cd85e0b23713fce) |
| `api.fadeandco.workers.dev` | 0.002 | [`66d5efce…`](https://stellar.expert/explorer/public/tx/66d5efce860a51477cbcf6512ab10205481dce161f53115126b0b38319c1cb4e) | [`e8270485…`](https://stellar.expert/explorer/public/tx/e82704859be1c50daf238656849ff95476dd90fd1d5b3f121a0bffd4621e1d67) |
| `api.webintel-api.workers.dev` | 0.002 | [`6e1f4600…`](https://stellar.expert/explorer/public/tx/6e1f4600186b16f6ceb87d1cc90d38368e5ec317c06e122f7c137b3b76c531b8) | [`777cbe37…`](https://stellar.expert/explorer/public/tx/777cbe377fa39e64a5426ed8d1780692392c19b3f6761b52699a8df1bebb67c8) |
| `api.companyrecords-api.workers.dev` | 0.002 | [`5ecd03a3…`](https://stellar.expert/explorer/public/tx/5ecd03a342fd0d4a17355ac0fe17225871304989982ace259cd9e0c895a5d2f6) | [`c8ad7d1f…`](https://stellar.expert/explorer/public/tx/c8ad7d1f888c369eb2c7123a9f93dbd5b950fee38d58bd97a114ae5f1600f0ca) |
| `api.healthtravel-api.workers.dev` | 0.002 | [`a217e282…`](https://stellar.expert/explorer/public/tx/a217e2822d0c73cceab12a7352055a3d5c6728277358e651ceacb7b85eb31470) | [`5b92e28e…`](https://stellar.expert/explorer/public/tx/5b92e28e453167b8c2ea34bb5b6a0f5daa27f25a0f2a45c2c0818c74c1fb4005) |
| `api.jobsproperty-api.workers.dev` | 0.002 | [`cfe70706…`](https://stellar.expert/explorer/public/tx/cfe70706067d97031d1639f78c5c55547d9d666f2c1768aba939c1cb8d952499) | [`4ddf1968…`](https://stellar.expert/explorer/public/tx/4ddf1968ee6ee1b4639aa1cd6fd791e4920edad8c6b549ae3e2e4c2aec0bd996) |
| `api.tradeenergy-api.workers.dev` | 0.002 | [`c5f045d3…`](https://stellar.expert/explorer/public/tx/c5f045d3f7bcfeb66f7835e20ee666baf410f432bfdfce7000d924bd9198df62) | [`c29a47fe…`](https://stellar.expert/explorer/public/tx/c29a47fe1c2a824ec47335a89320c31159873d151639d3ad279eb9876111c4d8) |
| `api.shopsocial-api.workers.dev` | 0.002 | [`d5336ce5…`](https://stellar.expert/explorer/public/tx/d5336ce5d83cb291320e5eb281ad903babdce53394176dfb45d209f34fe45938) | [`4f9693e3…`](https://stellar.expert/explorer/public/tx/4f9693e36fa7101802f72500871ffeb5ceef994e3ddde05c9f01af616e19ecfe) |

`data/checks-pubnet-2026-12-26.json` has the full rows.

Three hosts in the list were not bought from, so the registry says nothing about them and the client refuses them:

- `api.carbon-cashmere.de` and `app.heinrichstech.com` name their asset as `USDC:G…` or `USDC`, not as the USDC contract address. The checker pays only the USDC contract.
- `helprentdanang.com` asks 0.25 USDC, above the 0.05 limit we set for this round.

### Stellar testnet

| | |
|---|---|
| Registry contract | [`CBGEVVSBO6JHUNYQCKE7VYHBVVF3KIK2KFXHS4T74ECEKAO66AKLTMGV`](https://stellar.expert/explorer/testnet/contract/CBGEVVSBO6JHUNYQCKE7VYHBVVF3KIK2KFXHS4T74ECEKAO66AKLTMGV) |
| Deployed in | [`a8131109…`](https://stellar.expert/explorer/testnet/tx/a813110906990ce189c2dc8ddd4f15653ca6934c73103e53b62c55fc9c340b03) |
| Honest seller: payment | [`fc90dee8…`](https://stellar.expert/explorer/testnet/tx/fc90dee8bf9954263aafb64baa0344d1947f083ad572d57c2d49ca5208909b59) |
| Honest seller: record (delivered) | [`f17f4060…`](https://stellar.expert/explorer/testnet/tx/f17f4060d790a469f3da919210c8f8de7021a203759c128c241fa8222f0c3718) |
| Empty seller: payment | [`8d18d60f…`](https://stellar.expert/explorer/testnet/tx/8d18d60f9f5a27d5df0993b29c99570b179ca4eae10729497bf3f137947b760b) |
| Empty seller: record (charged, not delivered) | [`fec5770e…`](https://stellar.expert/explorer/testnet/tx/fec5770e7715428d4fc12acee52077606fe4926509e78ee64c6493f91ff6fb2f) |
| Testnet gateway: payment | [`c3e3728e…`](https://stellar.expert/explorer/testnet/tx/c3e3728e254f9388d9329525025f1d896964bb7cdde138dfa3a3d2b7a8b3979c) |
| Testnet gateway: record (delivered) | [`3cebe6b7…`](https://stellar.expert/explorer/testnet/tx/3cebe6b729985a56bd0f5ca5a186dd9e731a4faaa786a3a0ef0f1524c4980b82) |
| A purchase the client let through | [`38a68bee…`](https://stellar.expert/explorer/testnet/tx/38a68bee7e4f6cd2d6e8e239f8ad122d3c2882b09b57cb0fc63d7600741476fa) |

`data/checks-testnet-2026-12-23.json` has the full rows.

## The delivery rule

A purchase is **delivered** when the payment settled on-chain and a successful, non-empty response came back. A settled payment with any other response is **charged, not delivered**. No settlement is **not charged**, whatever the response was.

"Settled" is never the seller's word for it. The checker searches the USDC contract's events for a transfer from the buyer to the seller's address, for the exact amount, after the purchase began. The seller's receipt is compared with what was found, and the result of that comparison is saved too.

The client pays when the seller's latest check delivered, no more than 30 days ago. A later failure blocks the seller again; the earlier deliveries stay in the record.

## The contract

```
record(pay_to, host, resource, outcome, receipt, amount, payment_tx)   admin only
seller(pay_to, host) -> Option<Status>
payee(pay_to) -> Option<Status>
is_delivering(pay_to, host, max_age_secs) -> bool
payee_is_delivering(pay_to, max_age_secs) -> bool
admin() -> Address
set_admin(new_admin)                                                    admin only
```

A seller is keyed by the address it is paid at and the SHA-256 of its host name, because one address often stands behind several hosts. `payee` and `payee_is_delivering` answer for the address alone, for callers that know nothing else, such as a wallet contract.

The contract holds no money and moves none. A settled outcome must name its payment transaction, and an unsettled one must not.

Build and test it with the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30 or newer and Rust 1.91 or newer:

```sh
cargo test --workspace     # 10 tests of the registry, 4 of the example contract
stellar contract build
```

The deployed build is in `contracts/registry/wasm/` (SHA-256 `251e1bbef2476b438f4fe9023273b81445d06b38e5f0036cecb6cfaf8f15fae1`, the hash the explorer shows for the contract).

## Check sellers yourself

```sh
npm run sellers       # find the sellers that take USDC on Stellar, from the Bazaar catalog
npm run check:dry     # unpaid: is each seller up, and what does it ask for
npm run check         # paid, within ARRIVED_MAX_PER_CALL and ARRIVED_MAX_PER_RUN
npm run check -- --url http://localhost:4021/quote
```

`check` writes one file per day in `data/` and saves after every purchase, so a run that stops early continues where it left off. A purchase whose record did not get written is recorded on the next run, without buying again.

A seller that answers as if it was paid, while no transfer shows on-chain yet, is not written down as "not charged" straight away. The purchase stays pending, and a run made at least five minutes later looks for the transfer again before anything is recorded. Results reach a registry only when `ARRIVED_ADMIN_SECRET` is that registry's admin. To run your own, deploy the contract with your account as admin and set `ARRIVED_REGISTRY`.

Response bodies are never stored, only their size and SHA-256.

## Who pays for the checks

Reading the registry is free, for people and for contracts. It is public on-chain state and we do not charge for it.

Checking is what costs. Each check is the seller's price plus the record: 0.185 XLM for the first host of a payee and 0.096 XLM for each further host. The round of 18 sellers cost 0.068 USDC and 2.35 XLM, about 0.35 US dollars at the time. AgentPay paid for it.

That works for 18 sellers, not for hundreds checked every month. The way we would fund it is a check on demand: a buyer pays over x402 to have a seller checked now, the fee covers the purchase and the record, and the result goes into the same public registry. This is not built.

## What is not done, and what to know

- **No real seller has failed a check yet.** All 18 delivered, so the refusal after a taken payment is shown with the example seller on testnet, not with a real one.
- **Not every seller is covered.** Three of the 21 hosts were not bought from; the reasons are under "On-chain". The list itself comes from one catalog, so a seller that is not in the Coinbase Bazaar is not in it.
- **Writing costs XLM.** A record cost 0.096 to 0.185 XLM on mainnet. The checker offers 0.002 XLM for inclusion (`ARRIVED_INCLUSION_FEE`); at the network minimum, two of our records expired unincluded and had to be sent again.
- **One writer.** AgentPay runs the checker and is the only account that can write. A record is our statement about one purchase. The payment it names can be verified by anyone; the judgment that the response was valid cannot.
- **One purchase is a small sample.** A seller that delivered once can fail the next buyer. The record goes stale after 30 days for that reason.
- **"Delivered" means a successful, non-empty answer.** It does not grade the quality of the answer, so a seller that answers 200 with an error message inside counts as delivered.
- **A seller can recognise the checker.** It buys from one address with a fixed user agent. A seller could deliver to it and fail everyone else.
- **For a payee with several hosts, the payee-level answer follows the latest check on any of them.** A delivery on one host hides an earlier failure on another. The per-host answer, which the client uses, does not have this problem.
- **The contract does not stop one payment from being recorded twice.** The checker never does it, and every record is a public event that names its payment.
- **The writer role is handed over in one step** (`set_admin`), with no confirmation by the new account.
- **Records live 100 days from their last write**, and so does the contract instance. With a 30-day rule this only matters if the checker stops running.
- **The contract is not audited.** It holds no funds.
- **The example sellers are deliberately minimal** and are meant for testnet.

## Relation to other AgentPay work

AgentPay has run paid delivery checks of x402 sellers on Base since July 2026. That code is not in this repository; everything here was written for this hackathon, between 14 and 29 December 2026.

AgentPay has also applied to Stellar Instawards with a different piece of work: buying from sellers on other chains with USDC held on Stellar, with a receipt contract for those purchases. This registry is a separate contract with a separate purpose: a status per Stellar seller, not a receipt per cross-chain purchase.

## Layout

```
bin/arrived.mjs         the client: status, list, pay
src/index.mjs           the same check as a library
src/args.mjs            command-line arguments and the buyer's own request
src/check.mjs           the checker
src/buy.mjs             asking a seller for its price, and paying it
src/settlement.mjs      finding the transfer on-chain
src/gate.mjs            the rule the client pays by
src/registry.mjs        reading and writing the contract
src/sellers.mjs         finding sellers in the Bazaar catalog
src/x402.mjs            reading payment requests and receipts
contracts/registry      the Soroban contract and its tests
contracts/pay-guard     an example contract that reads the registry before it pays
examples/seller.mjs     an honest seller and one that returns nothing
data/                   seller lists and check results
```

## License

MIT
