#![cfg(test)]
extern crate std;

use super::*;
use soroban_sdk::testutils::{Address as _, Ledger};
use soroban_sdk::{token::StellarAssetClient, token::TokenClient, Address, Env};

struct World {
    env: Env,
    c: PausePayGuardianClient<'static>,
    token: TokenClient<'static>,
    gran: Address,     // sender
    stranger: Address, // receiver (could be a scammer)
    daughter: Address, // guardian
}

fn setup() -> World {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|l| l.timestamp = 1_000_000);

    let admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(admin);
    let token_id = sac.address();
    let gran = Address::generate(&env);
    StellarAssetClient::new(&env, &token_id).mint(&gran, &1_000);

    let id = env.register(PausePayGuardian, ());
    let c = PausePayGuardianClient::new(&env, &id);
    let token = TokenClient::new(&env, &token_id);
    World {
        stranger: Address::generate(&env),
        daughter: Address::generate(&env),
        env,
        c,
        token,
        gran,
    }
}

fn at(w: &World, t: u64) {
    w.env.ledger().with_mut(|l| l.timestamp = t);
}

fn send(w: &World, amount: i128, window: u64, guardian: bool) -> u64 {
    let g = if guardian {
        Some(w.daughter.clone())
    } else {
        None
    };
    w.c.send(&w.gran, &w.stranger, &w.token.address, &amount, &window, &g)
}

#[test]
fn send_moves_money_into_the_contract() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    assert_eq!(id, 0);
    assert_eq!(w.c.count(), 1);
    assert_eq!(w.token.balance(&w.gran), 900);
    assert_eq!(w.token.balance(&w.c.address), 100);
    let p = w.c.get(&id);
    assert_eq!(p.status, Status::Waiting);
    assert_eq!(p.unlock_at, 1_000_600);
    assert_eq!(p.guardian, Some(w.daughter.clone()));
}

#[test]
fn sender_can_undo_inside_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, false);
    at(&w, 1_000_599);
    w.c.cancel(&id);
    assert_eq!(w.token.balance(&w.gran), 1_000);
    assert_eq!(w.c.get(&id).status, Status::Cancelled);
}

#[test]
fn sender_cannot_undo_after_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, false);
    at(&w, 1_000_600);
    assert_eq!(w.c.try_cancel(&id), Err(Ok(Error::WindowOver)));
}

#[test]
fn receiver_cannot_claim_inside_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, false);
    at(&w, 1_000_599);
    assert_eq!(w.c.try_claim(&id), Err(Ok(Error::StillInWindow)));
}

#[test]
fn receiver_claims_after_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_600);
    w.c.claim(&id);
    assert_eq!(w.token.balance(&w.stranger), 100);
    assert_eq!(w.token.balance(&w.c.address), 0);
    assert_eq!(w.c.get(&id).status, Status::Claimed);
}

#[test]
fn guardian_freeze_blocks_the_receiver_even_after_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_100);
    w.c.freeze(&id);
    at(&w, 1_000_000 + 600 + 3_600); // long after the window
    assert_eq!(w.c.try_claim(&id), Err(Ok(Error::NotWaiting)));
    assert_eq!(w.token.balance(&w.stranger), 0);
}

#[test]
fn sender_can_cancel_a_frozen_payment_any_time() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_100);
    w.c.freeze(&id);
    at(&w, 1_000_000 + 86_400); // a day later
    w.c.cancel(&id);
    assert_eq!(w.token.balance(&w.gran), 1_000);
    assert_eq!(w.c.get(&id).status, Status::Cancelled);
}

#[test]
fn guardian_release_lets_the_receiver_claim() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_100);
    w.c.freeze(&id);
    w.c.release(&id);
    // still inside the original window: receiver must wait
    assert_eq!(w.c.try_claim(&id), Err(Ok(Error::StillInWindow)));
    at(&w, 1_000_600);
    w.c.claim(&id);
    assert_eq!(w.token.balance(&w.stranger), 100);
}

#[test]
fn guardian_can_only_freeze_inside_the_window() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_600);
    assert_eq!(w.c.try_freeze(&id), Err(Ok(Error::WindowOver)));
}

#[test]
fn no_guardian_means_no_freeze() {
    let w = setup();
    let id = send(&w, 100, 600, false);
    assert_eq!(w.c.try_freeze(&id), Err(Ok(Error::NoGuardian)));
    assert_eq!(w.c.try_release(&id), Err(Ok(Error::NoGuardian)));
}

#[test]
fn guardian_never_receives_money_in_any_path() {
    // Walk every path a guardian can influence and check the guardian's balance stays 0.
    let w = setup();
    let a = send(&w, 100, 600, true);
    let b = send(&w, 100, 600, true);
    let c = send(&w, 100, 600, true);
    at(&w, 1_000_100);
    w.c.freeze(&a);
    w.c.freeze(&b);
    w.c.freeze(&c);
    w.c.cancel(&a); // back to sender
    w.c.release(&b);
    at(&w, 1_000_600);
    w.c.claim(&b); // to receiver
    at(&w, 1_000_100 + MAX_HOLD);
    w.c.return_frozen(&c); // back to sender
    assert_eq!(w.token.balance(&w.daughter), 0);
    assert_eq!(w.token.balance(&w.gran), 900);
    assert_eq!(w.token.balance(&w.stranger), 100);
    assert_eq!(w.token.balance(&w.c.address), 0);
}

#[test]
fn frozen_payment_cannot_be_stuck_forever() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    at(&w, 1_000_100);
    w.c.freeze(&id);
    at(&w, 1_000_100 + MAX_HOLD - 1);
    assert_eq!(w.c.try_return_frozen(&id), Err(Ok(Error::HoldNotOver)));
    at(&w, 1_000_100 + MAX_HOLD);
    w.c.return_frozen(&id);
    assert_eq!(w.token.balance(&w.gran), 1_000);
}

#[test]
fn finished_payments_cannot_be_used_twice() {
    let w = setup();
    let id = send(&w, 100, 600, true);
    w.c.cancel(&id);
    assert_eq!(w.c.try_cancel(&id), Err(Ok(Error::AlreadyFinished)));
    assert_eq!(w.c.try_claim(&id), Err(Ok(Error::AlreadyFinished)));
    assert_eq!(w.c.try_freeze(&id), Err(Ok(Error::NotWaiting)));
    assert_eq!(w.c.try_release(&id), Err(Ok(Error::NotFrozen)));
    assert_eq!(w.c.try_return_frozen(&id), Err(Ok(Error::NotFrozen)));
    assert_eq!(w.token.balance(&w.gran), 1_000);
}

#[test]
fn bad_inputs_are_refused() {
    let w = setup();
    let t = w.token.address.clone();
    assert_eq!(
        w.c.try_send(&w.gran, &w.stranger, &t, &0, &600, &None),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(
        w.c.try_send(&w.gran, &w.stranger, &t, &-5, &600, &None),
        Err(Ok(Error::AmountNotPositive))
    );
    assert_eq!(
        w.c.try_send(&w.gran, &w.stranger, &t, &10, &(MIN_WINDOW - 1), &None),
        Err(Ok(Error::WindowOutOfRange))
    );
    assert_eq!(
        w.c.try_send(&w.gran, &w.stranger, &t, &10, &(MAX_WINDOW + 1), &None),
        Err(Ok(Error::WindowOutOfRange))
    );
    assert_eq!(
        w.c.try_send(&w.gran, &w.gran, &t, &10, &600, &None),
        Err(Ok(Error::SameSenderAndReceiver))
    );
    assert_eq!(
        w.c.try_send(
            &w.gran,
            &w.stranger,
            &t,
            &10,
            &600,
            &Some(w.stranger.clone())
        ),
        Err(Ok(Error::GuardianMustBeSomeoneElse))
    );
    assert_eq!(
        w.c.try_send(&w.gran, &w.stranger, &t, &10, &600, &Some(w.gran.clone())),
        Err(Ok(Error::GuardianMustBeSomeoneElse))
    );
    assert_eq!(w.c.try_get(&99), Err(Ok(Error::NotFound)));
    assert_eq!(w.token.balance(&w.gran), 1_000);
}

#[test]
fn only_the_right_person_can_act() {
    // Without mock_all_auths, a call is refused unless the named person signed.
    let w = setup();
    let id = send(&w, 100, 600, true);
    w.env.set_auths(&[]); // nobody has signed anything now
    assert!(w.c.try_cancel(&id).is_err()); // needs the sender
    assert!(w.c.try_freeze(&id).is_err()); // needs the guardian
    at(&w, 1_000_600);
    assert!(w.c.try_claim(&id).is_err()); // needs the receiver
    assert_eq!(w.token.balance(&w.c.address), 100);
}

#[test]
fn each_action_asks_the_right_signer() {
    use soroban_sdk::testutils::AuthorizedFunction;
    let w = setup();
    let id = send(&w, 100, 600, true);
    w.c.freeze(&id);
    let auths = w.env.auths();
    assert_eq!(auths.len(), 1);
    assert_eq!(auths[0].0, w.daughter);
    match &auths[0].1.function {
        AuthorizedFunction::Contract((addr, name, _)) => {
            assert_eq!(addr, &w.c.address);
            assert_eq!(name, &soroban_sdk::Symbol::new(&w.env, "freeze"));
        }
        _ => panic!("expected a contract call"),
    }
}
