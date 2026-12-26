use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    BytesN,
};

const DAY: u64 = 86_400;
const MAX_AGE: u64 = 30 * DAY;

struct World<'a> {
    env: Env,
    registry: registry::Client<'a>,
    guard: PayGuardClient<'a>,
    token: TokenClient<'a>,
    buyer: Address,
    seller: Address,
}

/// The deployed registry build, the guard that reads it, and a funded buyer.
fn world<'a>() -> World<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(1_800_000_000);

    let admin = Address::generate(&env);
    let registry_id = env.register(registry::WASM, (admin,));
    let guard_id = env.register(PayGuard, (registry_id.clone(), MAX_AGE));

    let issuer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(issuer);
    let buyer = Address::generate(&env);
    StellarAssetClient::new(&env, &asset.address()).mint(&buyer, &1_000_000);

    World {
        registry: registry::Client::new(&env, &registry_id),
        guard: PayGuardClient::new(&env, &guard_id),
        token: TokenClient::new(&env, &asset.address()),
        seller: Address::generate(&env),
        buyer,
        env,
    }
}

fn record(w: &World, outcome: registry::Outcome) {
    let hash = |byte: u8| BytesN::from_array(&w.env, &[byte; 32]);
    w.registry.record(
        &w.seller,
        &hash(1),
        &hash(2),
        &outcome,
        &true,
        &10_000,
        &hash(3),
    );
}

#[test]
fn pays_a_seller_with_a_delivery_on_record() {
    let w = world();
    record(&w, registry::Outcome::Delivered);

    assert!(w.guard.allows(&w.seller));
    w.guard.pay(&w.buyer, &w.token.address, &w.seller, &10_000);
    assert_eq!(w.token.balance(&w.seller), 10_000);
    assert_eq!(w.token.balance(&w.buyer), 990_000);
}

#[test]
fn refuses_a_seller_nobody_checked() {
    let w = world();

    assert!(!w.guard.allows(&w.seller));
    let refused = w
        .guard
        .try_pay(&w.buyer, &w.token.address, &w.seller, &10_000);
    assert_eq!(refused, Err(Ok(Error::SellerNotDelivering)));
    assert_eq!(w.token.balance(&w.seller), 0);
}

#[test]
fn refuses_a_seller_that_took_a_payment_and_did_not_deliver() {
    let w = world();
    record(&w, registry::Outcome::Delivered);
    record(&w, registry::Outcome::ChargedNotDelivered);

    let refused = w
        .guard
        .try_pay(&w.buyer, &w.token.address, &w.seller, &10_000);
    assert_eq!(refused, Err(Ok(Error::SellerNotDelivering)));
    assert_eq!(w.token.balance(&w.buyer), 1_000_000);
}

#[test]
fn refuses_when_the_delivery_is_too_old() {
    let w = world();
    record(&w, registry::Outcome::Delivered);

    w.env.ledger().set_timestamp(1_800_000_000 + MAX_AGE + 1);
    assert!(!w.guard.allows(&w.seller));
}
