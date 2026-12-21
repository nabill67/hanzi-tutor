"""Bayesian Knowledge Tracing (BKT) for Chapter 1 vocabulary.

Each word is a skill. For every student and word, BKT keeps P(known): the
probability the student has learned the word. Each piece of evidence updates it:

  1. Bayes rule with the answer:
       correct:  P(L|ok)  = P(L)(1-S) / [P(L)(1-S) + (1-P(L))G]
       wrong:    P(L|bad) = P(L)S     / [P(L)S     + (1-P(L))(1-G)]
  2. Chance to learn from the attempt:
       P(L) = P(L|obs) + (1 - P(L|obs)) * T

  G (guess) is the chance of being right without knowing the word, and S (slip)
  the chance of being wrong despite knowing it. They depend on the activity:
  a 4-option quiz is easy to guess, while a tone recording is hard to guess but
  the tone checker sometimes mishears (higher slip). Watching a lesson gives no
  right/wrong evidence, only a chance to learn.

A word counts as mastered once P(known) reaches MASTERY.
"""
P_INIT = 0.15         # P(L0): chance the student already knows a word before practising
P_LEARN = 0.15        # T: chance of learning the word from one practice attempt
P_LEARN_LESSON = 0.10 # chance of learning from watching Hanzi teach the word
MASTERY = 0.95

#            guess G, slip S
EVIDENCE = {
    "quiz": (0.25, 0.10),   # four options
    "quiz_hint": (0.50, 0.10),  # quiz answered after opening the hint: much easier to guess
    "game": (0.20, 0.10),   # match among five
    "tone": (0.10, 0.20),   # hard to fake a tone; the checker can mishear
}


def update(p, correct, kind):
    if kind not in EVIDENCE:
        return p + (1 - p) * P_LEARN_LESSON
    guess, slip = EVIDENCE[kind]
    if correct:
        posterior = p * (1 - slip) / (p * (1 - slip) + (1 - p) * guess)
    else:
        posterior = p * slip / (p * slip + (1 - p) * (1 - guess))
    return posterior + (1 - posterior) * P_LEARN


def p_correct(p, kind="quiz"):
    """Predicted chance the student answers the next question on this word correctly."""
    guess, slip = EVIDENCE[kind]
    return p * (1 - slip) + (1 - p) * guess


def trace(events):
    """events: (word, kind, correct) in time order; correct is None for lessons.

    Returns {word: {"p": P(known), "attempts": n, "correct": n, "history": [P after each event]}}.
    """
    state = {}
    for word, kind, correct in events:
        s = state.setdefault(word, {"p": P_INIT, "attempts": 0, "correct": 0, "history": []})
        if kind in EVIDENCE and correct is None:
            continue
        s["p"] = update(s["p"], bool(correct), kind)
        if kind in EVIDENCE:
            s["attempts"] += 1
            s["correct"] += int(bool(correct))
        s["history"].append(round(s["p"], 3))
    return state


def status(s):
    if not s or not s["history"]:
        return "new"
    return "mastered" if s["p"] >= MASTERY else "learning"
