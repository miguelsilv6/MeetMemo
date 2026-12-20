"""What changed between two versions of a transcript."""
from utils.transcript_diff import change_count, transcript_changes


def seg(text, speaker="SPEAKER_00", start="0.00", end="1.00", **extra):
    return {"speaker": speaker, "text": text, "start": start, "end": end, **extra}


def test_no_change_when_only_words_review_marks_or_time_format_differ():
    before = [seg("Olá"), seg("Adeus", start="1.0", end="2.5")]
    after = [seg("Olá", words=[], reviewed=True), seg("Adeus ", start=1, end="2.50")]
    assert transcript_changes(before, after) == []


def test_an_edited_line_is_one_replace_with_both_versions():
    before = [seg("um"), seg("dos"), seg("três")]
    after = [seg("um"), seg("dois"), seg("três")]
    changes = transcript_changes(before, after)
    assert changes == [{
        "op": "replace",
        "before": [{"index": 1, "speaker": "SPEAKER_00", "text": "dos",
                    "start": "0.00", "end": "1.00"}],
        "after": [{"index": 1, "speaker": "SPEAKER_00", "text": "dois",
                   "start": "0.00", "end": "1.00"}],
    }]
    assert change_count(changes) == 1


def test_an_inserted_or_deleted_line_does_not_shift_the_rest():
    before = [seg("a"), seg("b"), seg("c")]
    inserted = transcript_changes(before, [seg("a"), seg("novo"), seg("b"), seg("c")])
    assert [(c["op"], len(c["before"]), len(c["after"])) for c in inserted] == [("insert", 0, 1)]
    deleted = transcript_changes(before, [seg("a"), seg("c")])
    assert [(c["op"], c["before"][0]["text"]) for c in deleted] == [("delete", "b")]
    assert change_count(deleted) == 1


def test_speaker_and_time_changes_count():
    before = [seg("a"), seg("b")]
    after = [seg("a", speaker="Ana"), seg("b", end="1.40")]
    assert change_count(transcript_changes(before, after)) == 2
