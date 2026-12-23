use super::*;
use soroban_sdk::testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke};
use soroban_sdk::{Env, IntoVal};

const DAY: u64 = 86_400;
const T0: u64 = 1_800_000_000;

struct Setup {
    env: Env,
    client: DeliveryRegistryClient<'static>,
    admin: Address,
    seller: Address,
    host: BytesN<32>,
    resource: BytesN<32>,
}

fn setup() -> Setup {
    let env = Env::default();
    env.ledger().set_timestamp(T0);
    let admin = Address::generate(&env);
    let id = env.register(DeliveryRegistry, (admin.clone(),));
    let client = DeliveryRegistryClient::new(&env, &id);
    let seller = Address::generate(&env);
    let host = BytesN::from_array(&env, &[7u8; 32]);
    let resource = BytesN::from_array(&env, &[9u8; 32]);
    Setup {
        env,
        client,
        admin,
        seller,
        host,
        resource,
    }
}

fn tx(env: &Env, n: u8) -> BytesN<32> {
    BytesN::from_array(env, &[n; 32])
}

fn record(s: &Setup, outcome: Outcome, payment_tx: &BytesN<32>) {
    s.client.record(
        &s.seller,
        &s.host,
        &s.resource,
        &outcome,
        &true,
        &10_000,
        payment_tx,
    );
}

#[test]
fn unknown_seller_is_not_delivering() {
    let s = setup();
    assert_eq!(s.client.seller(&s.seller, &s.host), None);
    assert!(!s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    assert!(!s.client.payee_is_delivering(&s.seller, &(30 * DAY)));
}

#[test]
fn a_delivery_makes_the_seller_payable() {
    let s = setup();
    s.env.mock_all_auths();
    record(&s, Outcome::Delivered, &tx(&s.env, 1));

    assert!(s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    assert!(s.client.payee_is_delivering(&s.seller, &(30 * DAY)));
    let st = s.client.seller(&s.seller, &s.host).unwrap();
    assert_eq!(st.delivered, 1);
    assert_eq!(st.last_delivered_at, T0);
    assert_eq!(st.last.payment_tx, tx(&s.env, 1));
    assert_eq!(st.last.amount, 10_000);
}

#[test]
fn a_later_failure_blocks_the_seller_and_keeps_the_history() {
    let s = setup();
    s.env.mock_all_auths();
    record(&s, Outcome::Delivered, &tx(&s.env, 1));
    s.env.ledger().set_timestamp(T0 + DAY);
    record(&s, Outcome::ChargedNotDelivered, &tx(&s.env, 2));

    assert!(!s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    let st = s.client.seller(&s.seller, &s.host).unwrap();
    assert_eq!(
        (st.delivered, st.charged_not_delivered, st.not_charged),
        (1, 1, 0)
    );
    assert_eq!(st.last_delivered_at, T0);
    assert_eq!(st.last.outcome, Outcome::ChargedNotDelivered);
}

#[test]
fn a_delivery_goes_stale() {
    let s = setup();
    s.env.mock_all_auths();
    record(&s, Outcome::Delivered, &tx(&s.env, 1));

    s.env.ledger().set_timestamp(T0 + 30 * DAY);
    assert!(s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    s.env.ledger().set_timestamp(T0 + 30 * DAY + 1);
    assert!(!s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
}

#[test]
fn not_charged_is_not_a_delivery() {
    let s = setup();
    s.env.mock_all_auths();
    record(&s, Outcome::NotCharged, &tx(&s.env, 0));

    assert!(!s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    assert_eq!(s.client.seller(&s.seller, &s.host).unwrap().not_charged, 1);
}

#[test]
fn hosts_of_one_payee_are_tracked_apart_and_together() {
    let s = setup();
    s.env.mock_all_auths();
    let other_host = BytesN::from_array(&s.env, &[8u8; 32]);
    record(&s, Outcome::Delivered, &tx(&s.env, 1));
    s.client.record(
        &s.seller,
        &other_host,
        &s.resource,
        &Outcome::ChargedNotDelivered,
        &false,
        &20_000,
        &tx(&s.env, 2),
    );

    assert!(s.client.is_delivering(&s.seller, &s.host, &(30 * DAY)));
    assert!(!s.client.is_delivering(&s.seller, &other_host, &(30 * DAY)));
    // The payee view follows the latest check on any host.
    assert!(!s.client.payee_is_delivering(&s.seller, &(30 * DAY)));
    let p = s.client.payee(&s.seller).unwrap();
    assert_eq!((p.delivered, p.charged_not_delivered), (1, 1));
}

#[test]
fn only_the_admin_can_record() {
    let s = setup();
    let stranger = Address::generate(&s.env);
    let args = (
        s.seller.clone(),
        s.host.clone(),
        s.resource.clone(),
        Outcome::Delivered,
        true,
        10_000i128,
        tx(&s.env, 1),
    );
    let res = s
        .client
        .mock_auths(&[MockAuth {
            address: &stranger,
            invoke: &MockAuthInvoke {
                contract: &s.client.address,
                fn_name: "record",
                args: args.into_val(&s.env),
                sub_invokes: &[],
            },
        }])
        .try_record(
            &s.seller,
            &s.host,
            &s.resource,
            &Outcome::Delivered,
            &true,
            &10_000,
            &tx(&s.env, 1),
        );
    assert!(res.is_err());
    assert_eq!(s.client.seller(&s.seller, &s.host), None);
}

#[test]
fn a_settled_outcome_needs_a_transaction_hash() {
    let s = setup();
    s.env.mock_all_auths();
    let res = s.client.try_record(
        &s.seller,
        &s.host,
        &s.resource,
        &Outcome::Delivered,
        &true,
        &10_000,
        &tx(&s.env, 0),
    );
    assert_eq!(res, Err(Ok(Error::PaymentTxMismatch)));
    let res = s.client.try_record(
        &s.seller,
        &s.host,
        &s.resource,
        &Outcome::NotCharged,
        &false,
        &10_000,
        &tx(&s.env, 5),
    );
    assert_eq!(res, Err(Ok(Error::PaymentTxMismatch)));
}

#[test]
fn a_negative_amount_is_refused() {
    let s = setup();
    s.env.mock_all_auths();
    let res = s.client.try_record(
        &s.seller,
        &s.host,
        &s.resource,
        &Outcome::Delivered,
        &true,
        &-1,
        &tx(&s.env, 1),
    );
    assert_eq!(res, Err(Ok(Error::NegativeAmount)));
}

#[test]
fn the_admin_can_hand_over_the_writer_role() {
    let s = setup();
    s.env.mock_all_auths();
    let next = Address::generate(&s.env);
    s.client.set_admin(&next);
    assert_eq!(s.client.admin(), next);
    assert_ne!(s.client.admin(), s.admin);
}
