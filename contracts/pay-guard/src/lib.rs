//! Example: a contract that reads the delivery registry before it pays.
//!
//! `pay` moves tokens from a buyer to a seller only if the registry says the
//! seller's latest paid check delivered, recently enough. This is the smallest
//! form of the check a wallet or spending policy would make. It is an example,
//! not a wallet: it has no limits, no allow-list and no owner.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, Env};

/// The registry's interface, taken from the build that is deployed.
mod registry {
    soroban_sdk::contractimport!(file = "../registry/wasm/delivery_registry.wasm");
}

#[contracttype]
#[derive(Clone)]
enum Key {
    Registry,
    MaxAgeSecs,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The registry has no recent delivery on record for this seller.
    SellerNotDelivering = 1,
}

#[contract]
pub struct PayGuard;

#[contractimpl]
impl PayGuard {
    /// `registry` is the delivery registry to ask; a delivery older than
    /// `max_age_secs` does not count.
    pub fn __constructor(env: Env, registry: Address, max_age_secs: u64) {
        env.storage().instance().set(&Key::Registry, &registry);
        env.storage()
            .instance()
            .set(&Key::MaxAgeSecs, &max_age_secs);
    }

    /// Would `pay` let a payment to `pay_to` through right now?
    pub fn allows(env: Env, pay_to: Address) -> bool {
        let registry: Address = env.storage().instance().get(&Key::Registry).unwrap();
        let max_age_secs: u64 = env.storage().instance().get(&Key::MaxAgeSecs).unwrap();
        registry::Client::new(&env, &registry).payee_is_delivering(&pay_to, &max_age_secs)
    }

    /// Pays `amount` of `token` from `from` to `pay_to`, or refuses and moves nothing.
    pub fn pay(
        env: Env,
        from: Address,
        token: Address,
        pay_to: Address,
        amount: i128,
    ) -> Result<(), Error> {
        from.require_auth();
        if !Self::allows(env.clone(), pay_to.clone()) {
            return Err(Error::SellerNotDelivering);
        }
        token::Client::new(&env, &token).transfer(&from, &pay_to, &amount);
        Ok(())
    }
}

#[cfg(test)]
mod test;
