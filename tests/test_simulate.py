"""The simulator as a client-side example: nothing gets lost, whatever the receiver answers."""
import importlib.util
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("simulate", Path(__file__).parents[1] / "tools" / "simulate.py")
simulate = importlib.util.module_from_spec(spec)
spec.loader.exec_module(simulate)

SESSION = "/v1/sessions/S"


class Receiver(simulate.Client):
    """Answers itself: keeps what arrives, forgets everything when told to."""

    def __init__(self, limit: int = 1000) -> None:
        super().__init__("http://nowhere", "token")
        self.limit = limit
        self.got: list | None = None
        self.seqs: list[int] = []

    def _send(self, path: str, body: dict) -> int:
        self.seqs.append(body["seq"])
        if path == "/v1/sessions":
            self.got = []
        elif self.got is None:
            return 404
        if len(body.get("samples", [])) > self.limit:
            return 413
        self.got += [s["active"] for s in body["samples"]] if "samples" in body else [body.get("type", path)]
        return 200


def play(receiver: Receiver, forget_at: int = -1) -> None:
    receiver.post("/v1/sessions", {"sessionId": "S"})
    receiver.post(f"{SESSION}/events", {"type": "step"})
    for second in range(1, 301):
        if second == forget_at:
            receiver.got = None
        receiver.post(f"{SESSION}/samples", {"samples": [{"active": second}]})
        if second == 200:
            receiver.post(f"{SESSION}/events", {"type": "lap"})
    receiver.post(f"{SESSION}/end", {"type": "end"})


WHOLE = ["/v1/sessions", "step", *range(1, 201), "lap", *range(201, 301), "end"]


@pytest.mark.parametrize("forget_at", [-1, 2, 150, 300])
def test_the_whole_session_arrives_once_and_in_order(forget_at):
    receiver = Receiver()
    play(receiver, forget_at)
    assert receiver.got == WHOLE
    assert receiver.seqs == list(range(len(receiver.seqs)))


def test_too_large_a_batch_is_halved():
    receiver = Receiver(limit=20)
    play(receiver, forget_at=250)
    assert receiver.got == WHOLE
