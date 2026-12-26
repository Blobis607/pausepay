//! PausePay Guardian
//!
//! A payment waits in this contract for an "undo window". During that window:
//!
//! - the SENDER can cancel and get the money back,
//! - an optional GUARDIAN (a trusted family member or friend) can FREEZE it,
//! - the RECEIVER cannot collect yet.
//!
//! After the window, if nobody froze or cancelled it, the receiver claims it.
//!
//! The guardian has a brake pedal, not a steering wheel: it can freeze or
//! release a payment, but it can never send the money anywhere. A frozen payment
//! can only go back to the sender (sender cancels, or anyone triggers the return
//! after MAX_HOLD), or onward to the receiver if the guardian releases it.
//! So no payment can ever be stuck forever, and nobody but the sender or the
//! receiver can ever receive the funds.

#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env,
};

/// Shortest undo window (seconds).
pub const MIN_WINDOW: u64 = 30;
/// Longest undo window (seconds): 7 days.
pub const MAX_WINDOW: u64 = 7 * 24 * 60 * 60;
/// How long a frozen payment may stay frozen before anyone can return it to the sender: 7 days.
pub const MAX_HOLD: u64 = 7 * 24 * 60 * 60;

// Keep payment records alive on the ledger for about 30 days (ledgers close roughly every 5-6 s).
const TTL_THRESHOLD: u32 = 17_280 * 7;
const TTL_EXTEND_TO: u32 = 17_280 * 30;

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Status {
    /// Waiting: the sender may cancel, the guardian may freeze, the receiver waits for the window to end.
    Waiting,
    /// Frozen by the guardian: only the sender (cancel), the guardian (release), or the hold timeout can move it.
    Frozen,
    /// Returned to the sender.
    Cancelled,
    /// Paid to the receiver.
    Claimed,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Payment {
    pub from: Address,
    pub to: Address,
    pub token: Address,
    pub amount: i128,
    /// Optional trusted guardian who can freeze the payment during the window.
    pub guardian: Option<Address>,
    pub created_at: u64,
    /// The receiver can claim from this time on (if the payment is Waiting).
    pub unlock_at: u64,
    /// When the guardian froze it (0 if never frozen).
    pub frozen_at: u64,
    pub status: Status,
}

#[contracttype]
enum Key {
    NextId,
    Payment(u64),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    AmountNotPositive = 1,
    WindowOutOfRange = 2,
    SameSenderAndReceiver = 3,
    GuardianMustBeSomeoneElse = 4,
    NotFound = 5,
    NotWaiting = 6,
    WindowOver = 7,
    StillInWindow = 8,
    NoGuardian = 9,
    NotFrozen = 10,
    HoldNotOver = 11,
    AlreadyFinished = 12,
}

// Events: apps and explorers can follow every step of a payment.
#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Sent {
    #[topic]
    pub id: u64,
    pub from: Address,
    pub to: Address,
    pub amount: i128,
    pub unlock_at: u64,
    pub has_guardian: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Cancelled {
    #[topic]
    pub id: u64,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Frozen {
    #[topic]
    pub id: u64,
    pub at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Released {
    #[topic]
    pub id: u64,
    pub at: u64,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Claimed {
    #[topic]
    pub id: u64,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ReturnedAfterHold {
    #[topic]
    pub id: u64,
    pub amount: i128,
}

#[contract]
pub struct PausePayGuardian;

#[contractimpl]
impl PausePayGuardian {
    /// Send `amount` of `token` from `from` to `to`, held for `window` seconds.
    /// `guardian` is optional. Returns the payment id.
    pub fn send(
        env: Env,
        from: Address,
        to: Address,
        token: Address,
        amount: i128,
        window: u64,
        guardian: Option<Address>,
    ) -> Result<u64, Error> {
        from.require_auth();
        if amount <= 0 {
            return Err(Error::AmountNotPositive);
        }
        if !(MIN_WINDOW..=MAX_WINDOW).contains(&window) {
            return Err(Error::WindowOutOfRange);
        }
        if from == to {
            return Err(Error::SameSenderAndReceiver);
        }
        if let Some(g) = &guardian {
            if *g == from || *g == to {
                return Err(Error::GuardianMustBeSomeoneElse);
            }
        }

        // Move the money into this contract (the sender signed for this).
        token::Client::new(&env, &token).transfer(&from, env.current_contract_address(), &amount);

        let now = env.ledger().timestamp();
        let id: u64 = env.storage().instance().get(&Key::NextId).unwrap_or(0);
        env.storage().instance().set(&Key::NextId, &(id + 1));
        env.storage()
            .instance()
            .extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);

        let p = Payment {
            from: from.clone(),
            to: to.clone(),
            token,
            amount,
            guardian,
            created_at: now,
            unlock_at: now + window,
            frozen_at: 0,
            status: Status::Waiting,
        };
        save(&env, id, &p);
        Sent {
            id,
            from,
            to,
            amount,
            unlock_at: p.unlock_at,
            has_guardian: p.guardian.is_some(),
        }
        .publish(&env);
        Ok(id)
    }

    /// Sender takes the money back: allowed while Waiting inside the window, or any time while Frozen.
    pub fn cancel(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load(&env, id)?;
        p.from.require_auth();
        let now = env.ledger().timestamp();
        match p.status {
            Status::Waiting if now < p.unlock_at => {}
            Status::Waiting => return Err(Error::WindowOver),
            Status::Frozen => {}
            _ => return Err(Error::AlreadyFinished),
        }
        pay(&env, &p.token, &p.from, p.amount);
        p.status = Status::Cancelled;
        save(&env, id, &p);
        Cancelled {
            id,
            amount: p.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Guardian freezes a suspicious payment. Only inside the window, only while Waiting.
    pub fn freeze(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load(&env, id)?;
        let g = p.guardian.clone().ok_or(Error::NoGuardian)?;
        g.require_auth();
        let now = env.ledger().timestamp();
        if p.status != Status::Waiting {
            return Err(Error::NotWaiting);
        }
        if now >= p.unlock_at {
            return Err(Error::WindowOver);
        }
        p.status = Status::Frozen;
        p.frozen_at = now;
        save(&env, id, &p);
        Frozen { id, at: now }.publish(&env);
        Ok(())
    }

    /// Guardian decides the payment is fine after all. The receiver may then claim
    /// once the original window has passed (at once, if it already has).
    pub fn release(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load(&env, id)?;
        let g = p.guardian.clone().ok_or(Error::NoGuardian)?;
        g.require_auth();
        if p.status != Status::Frozen {
            return Err(Error::NotFrozen);
        }
        p.status = Status::Waiting;
        save(&env, id, &p);
        Released {
            id,
            at: env.ledger().timestamp(),
        }
        .publish(&env);
        Ok(())
    }

    /// Receiver collects after the window, if nobody cancelled or froze it.
    pub fn claim(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load(&env, id)?;
        p.to.require_auth();
        let now = env.ledger().timestamp();
        match p.status {
            Status::Waiting if now >= p.unlock_at => {}
            Status::Waiting => return Err(Error::StillInWindow),
            Status::Frozen => return Err(Error::NotWaiting),
            _ => return Err(Error::AlreadyFinished),
        }
        pay(&env, &p.token, &p.to, p.amount);
        p.status = Status::Claimed;
        save(&env, id, &p);
        Claimed {
            id,
            amount: p.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Safety valve: a payment frozen for longer than MAX_HOLD goes back to the sender.
    /// Anyone may call this, but the money can only go to the sender.
    pub fn return_frozen(env: Env, id: u64) -> Result<(), Error> {
        let mut p = load(&env, id)?;
        if p.status != Status::Frozen {
            return Err(Error::NotFrozen);
        }
        if env.ledger().timestamp() < p.frozen_at + MAX_HOLD {
            return Err(Error::HoldNotOver);
        }
        pay(&env, &p.token, &p.from, p.amount);
        p.status = Status::Cancelled;
        save(&env, id, &p);
        ReturnedAfterHold {
            id,
            amount: p.amount,
        }
        .publish(&env);
        Ok(())
    }

    /// Read a payment.
    pub fn get(env: Env, id: u64) -> Result<Payment, Error> {
        load(&env, id)
    }

    /// How many payments have been created (ids run from 0 to count-1).
    pub fn count(env: Env) -> u64 {
        env.storage().instance().get(&Key::NextId).unwrap_or(0)
    }
}

fn load(env: &Env, id: u64) -> Result<Payment, Error> {
    env.storage()
        .persistent()
        .get(&Key::Payment(id))
        .ok_or(Error::NotFound)
}

fn save(env: &Env, id: u64, p: &Payment) {
    let key = Key::Payment(id);
    env.storage().persistent().set(&key, p);
    env.storage()
        .persistent()
        .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
}

fn pay(env: &Env, token: &Address, to: &Address, amount: i128) {
    token::Client::new(env, token).transfer(&env.current_contract_address(), to, &amount);
}

#[cfg(test)]
mod test;
