//! Delivery registry: the latest paid-check result for each x402 seller on Stellar.
//!
//! One writer (the checker) records what happened when it bought from a seller.
//! Anyone can read, including other contracts: a wallet policy can call
//! `payee_is_delivering` before it lets a payment through.
//!
//! The contract holds no money and moves none. A record is the checker's own
//! statement about one purchase; the payment it names can be verified on-chain.
#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_EXTEND_TO: u32 = 100 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND_TO - DAY_IN_LEDGERS;

/// What a paid check found.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Outcome {
    /// The payment settled and a valid response came back.
    Delivered = 1,
    /// The payment settled and the seller returned nothing usable.
    ChargedNotDelivered = 2,
    /// The seller refused or failed before any payment settled.
    NotCharged = 3,
}

/// One paid check of one seller endpoint.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Check {
    pub outcome: Outcome,
    /// Whether the seller returned a settlement receipt with the response.
    pub receipt: bool,
    /// Amount the seller asked for, in the asset's smallest unit.
    pub amount: i128,
    /// Hash of the settlement transaction; all zeros when nothing settled.
    pub payment_tx: BytesN<32>,
    /// SHA-256 of the endpoint URL that was bought.
    pub resource: BytesN<32>,
    /// Ledger close time when the check was recorded.
    pub checked_at: u64,
}

/// Running status of a seller.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Status {
    pub last: Check,
    /// Close time of the most recent delivery; 0 if there has been none.
    pub last_delivered_at: u64,
    pub delivered: u32,
    pub charged_not_delivered: u32,
    pub not_charged: u32,
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Admin,
    /// Status of one host run by one payee: (pay_to, sha256(host)).
    Seller(Address, BytesN<32>),
    /// Status of a payee across all of its hosts.
    Payee(Address),
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// A settled outcome needs a transaction hash, and an unsettled one must not carry one.
    PaymentTxMismatch = 1,
    NegativeAmount = 2,
}

#[contractevent(topics = ["checked"])]
pub struct Checked {
    #[topic]
    pub pay_to: Address,
    #[topic]
    pub host: BytesN<32>,
    pub outcome: Outcome,
    pub payment_tx: BytesN<32>,
}

#[contract]
pub struct DeliveryRegistry;

#[contractimpl]
impl DeliveryRegistry {
    pub fn __constructor(env: Env, admin: Address) {
        env.storage().instance().set(&Key::Admin, &admin);
    }

    /// Record one paid check. Only the admin (the checker) can write.
    pub fn record(
        env: Env,
        pay_to: Address,
        host: BytesN<32>,
        resource: BytesN<32>,
        outcome: Outcome,
        receipt: bool,
        amount: i128,
        payment_tx: BytesN<32>,
    ) -> Result<(), Error> {
        Self::admin(env.clone()).require_auth();

        if amount < 0 {
            return Err(Error::NegativeAmount);
        }
        let settled = outcome != Outcome::NotCharged;
        let has_tx = payment_tx != BytesN::from_array(&env, &[0u8; 32]);
        if settled != has_tx {
            return Err(Error::PaymentTxMismatch);
        }

        let check = Check {
            outcome,
            receipt,
            amount,
            payment_tx: payment_tx.clone(),
            resource,
            checked_at: env.ledger().timestamp(),
        };
        Self::apply(&env, &Key::Seller(pay_to.clone(), host.clone()), &check);
        Self::apply(&env, &Key::Payee(pay_to.clone()), &check);
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        Checked {
            pay_to,
            host,
            outcome,
            payment_tx,
        }
        .publish(&env);
        Ok(())
    }

    /// Status of one host run by `pay_to`, or None if it was never checked.
    pub fn seller(env: Env, pay_to: Address, host: BytesN<32>) -> Option<Status> {
        env.storage().persistent().get(&Key::Seller(pay_to, host))
    }

    /// Status of a payee across all of its hosts, or None if it was never checked.
    pub fn payee(env: Env, pay_to: Address) -> Option<Status> {
        env.storage().persistent().get(&Key::Payee(pay_to))
    }

    /// True only if the latest check of this host delivered, no more than
    /// `max_age_secs` ago. Unknown, stale and failed sellers all answer false.
    pub fn is_delivering(env: Env, pay_to: Address, host: BytesN<32>, max_age_secs: u64) -> bool {
        Self::fresh_delivery(&env, Self::seller(env.clone(), pay_to, host), max_age_secs)
    }

    /// Same rule for callers that know only the payment address, such as a
    /// wallet policy contract: the payee's latest check, on any host, delivered.
    pub fn payee_is_delivering(env: Env, pay_to: Address, max_age_secs: u64) -> bool {
        Self::fresh_delivery(&env, Self::payee(env.clone(), pay_to), max_age_secs)
    }

    pub fn admin(env: Env) -> Address {
        env.storage().instance().get(&Key::Admin).unwrap()
    }

    /// Hand the writer role to another address.
    pub fn set_admin(env: Env, new_admin: Address) {
        Self::admin(env.clone()).require_auth();
        env.storage().instance().set(&Key::Admin, &new_admin);
    }

    fn apply(env: &Env, key: &Key, check: &Check) {
        let store = env.storage().persistent();
        let mut status: Status = store.get(key).unwrap_or(Status {
            last: check.clone(),
            last_delivered_at: 0,
            delivered: 0,
            charged_not_delivered: 0,
            not_charged: 0,
        });
        status.last = check.clone();
        match check.outcome {
            Outcome::Delivered => {
                status.delivered += 1;
                status.last_delivered_at = check.checked_at;
            }
            Outcome::ChargedNotDelivered => status.charged_not_delivered += 1,
            Outcome::NotCharged => status.not_charged += 1,
        }
        store.set(key, &status);
        store.extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    fn fresh_delivery(env: &Env, status: Option<Status>, max_age_secs: u64) -> bool {
        match status {
            Some(s) => {
                s.last.outcome == Outcome::Delivered
                    && env.ledger().timestamp().saturating_sub(s.last.checked_at) <= max_age_secs
            }
            None => false,
        }
    }
}

#[cfg(test)]
mod test;
