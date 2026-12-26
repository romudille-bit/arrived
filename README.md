# Arrived, by [AgentPay](https://agentpay.tools)

**Pay a Stellar x402 seller only if it has delivered before.**

With x402, an AI agent pays first and hopes the answer arrives. Wallets built for agents limit how much they spend and whom they may pay. None of them knows whether the seller delivers.

Arrived adds that one fact. It buys from each seller once, records on Stellar what came back, and gives agents a client that pays only sellers with a delivery on record.

Built for [Stellar Hacks: Full Orbit](https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail), December 2026.

## The three parts

1. **The checker** (`src/check.mjs`) makes one real purchase from a seller with the stock `@x402/stellar` client, using the example call the seller publishes for itself. It then looks for the USDC transfer on-chain, whatever the seller answered.
2. **The registry** (`contracts/registry`) is a small Soroban contract that holds the latest result for each seller. One account writes. Anyone can read, including other contracts: a wallet policy can call `payee_is_delivering` before it lets a payment through.
3. **The client** (`bin/arrived.mjs`) asks the registry before it pays. A seller that delivered recently is paid. A seller that took a payment and returned nothing is refused, and so is a seller nobody has checked.

## Try it without a key

You need Node 22 or newer. Nothing below needs an account, a key or money: it reads the registry on Stellar testnet.

```sh
npm ci
npm test          # 24 unit tests
npm run list      # what the registry says about each known seller
```

```
registry CBGEVVSBO6JHUNYQCKE7VYHBVVF3KIK2KFXHS4T74ECEKAO66AKLTMGV on stellar:testnet

PAY    localhost:4021                            delivered when checked 0 days ago (1 delivery on record)
REFUSE localhost:4022                            the latest check, 0 days ago, found the seller took the payment and did not deliver
PAY    gateway-testnet-production.up.railway.app delivered when checked 0 days ago (1 delivery on record)
```

The first two are the example sellers in this repository. Start them and ask about each:

```sh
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

`status` exits 0 for PAY and 3 for REFUSE, so a script or an agent can branch on it.

## Pay through it

Paying needs a Stellar testnet account that holds a little testnet USDC. Copy `.env.example` to `.env` and set `ARRIVED_PAYER_SECRET`.

```sh
npm run pay -- http://localhost:4021/quote    # paid: the seller has a delivery on record
npm run pay -- http://localhost:4022/quote    # refused: nothing is signed, nothing is paid
```

The refusal happens before any payment is signed. `ARRIVED_MAX_PER_CALL` caps the price the client accepts.

## On-chain

Stellar testnet:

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

Every row of `data/checks-testnet-2026-12-23.json` carries the payment and the record it led to.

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
cargo test -p delivery-registry     # 10 tests
stellar contract build
```

The deployed build is in `contracts/registry/wasm/`.

## Check sellers yourself

```sh
npm run sellers       # find the sellers that take USDC on Stellar, from the Bazaar catalog
npm run check:dry     # unpaid: is each seller up, and what does it ask for
npm run check         # paid, within ARRIVED_MAX_PER_CALL and ARRIVED_MAX_PER_RUN
npm run check -- --url http://localhost:4021/quote
```

`check` writes one file per day in `data/` and saves after every purchase, so a run that stops early continues where it left off. Results reach a registry only when `ARRIVED_ADMIN_SECRET` is that registry's admin. To run your own, deploy the contract with your account as admin and set `ARRIVED_REGISTRY`.

Response bodies are never stored, only their size and SHA-256.

## What is not done, and what to know

- **Testnet only, so far.** The registry is deployed on testnet. The real sellers are on mainnet: `data/sellers.json` lists the hosts in the Coinbase Bazaar that take USDC on Stellar mainnet. A mainnet registry and a recorded round of purchases from those sellers are the next step.
- **One writer.** AgentPay runs the checker and is the only account that can write. A record is our statement about one purchase. The payment it names can be verified by anyone; the judgment that the response was valid cannot.
- **One purchase is a small sample.** A seller that delivered once can fail the next buyer. The record goes stale after 30 days for that reason.
- **"Delivered" means a successful, non-empty answer.** It does not grade the quality of the answer.
- **The contract is not audited.** It holds no funds.
- **The example sellers are deliberately minimal** and are meant for testnet.

## Relation to other AgentPay work

AgentPay has run paid delivery checks of x402 sellers on Base since July 2026. That code is not in this repository; everything here was written for this hackathon, between 14 and 29 December 2026.

AgentPay has also applied to Stellar Instawards with a different piece of work: buying from sellers on other chains with USDC held on Stellar, with a receipt contract for those purchases. This registry is a separate contract with a separate purpose: a status per Stellar seller, not a receipt per cross-chain purchase.

## Layout

```
bin/arrived.mjs         the client: status, list, pay
src/check.mjs           the checker
src/buy.mjs             asking a seller for its price, and paying it
src/settlement.mjs      finding the transfer on-chain
src/gate.mjs            the rule the client pays by
src/registry.mjs        reading and writing the contract
src/sellers.mjs         finding sellers in the Bazaar catalog
src/x402.mjs            reading payment requests and receipts
contracts/registry      the Soroban contract and its tests
examples/seller.mjs     an honest seller and one that returns nothing
data/                   seller lists and check results
```

## License

MIT
