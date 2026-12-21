"""
How LLM answers are requested and read: Qwen3's thinking is switched off,
reasoning is never taken for the answer, and an unusable answer says why.

The cut-off cases reproduce what Ollama returned for qwen3:1.7b: the whole
token budget spent on `reasoning`, `content` empty and
`finish_reason: "length"`.
"""
import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from services.summary_service import QWEN3_NO_THINK, SummaryService, _split_transcript

TRANSCRIPT = (
    "SPEAKER_00: Bom dia, fala a Ana do apoio ao cliente, em que posso ajudar hoje?\n"
    "SPEAKER_01: Bom dia, o meu nome é João Silva e a minha encomenda não chegou."
)


def _settings(model="qwen3:1.7b"):
    return SimpleNamespace(
        llm_api_url="http://fake-llm",
        llm_model_name=model,
        llm_api_key=None,
        llm_timeout=60.0,
    )


class _Response:
    def __init__(self, message, finish_reason):
        self._data = {"choices": [{"message": message, "finish_reason": finish_reason}]}

    def raise_for_status(self):
        return None

    def json(self):
        return self._data


class _Client:
    """Returns a canned chat completion and records each request payload."""

    def __init__(self, content, finish_reason="stop", reasoning=None):
        self.message = {"role": "assistant", "content": content}
        if reasoning is not None:
            self.message["reasoning"] = reasoning
        self.finish_reason = finish_reason
        self.payloads = []

    async def post(self, url, headers=None, json=None, timeout=None):
        self.payloads.append(json)
        self.timeouts = getattr(self, "timeouts", []) + [timeout]
        return _Response(self.message, self.finish_reason)


def _user_prompt(client):
    return client.payloads[-1]["messages"][-1]["content"]


# --- Qwen3 thinking ------------------------------------------------------------


@pytest.mark.parametrize("model", ["qwen3:1.7b", "Qwen3-8B-Instruct"])
def test_qwen3_requests_switch_thinking_off(model):
    client = _Client("# Resumo")
    service = SummaryService(client, _settings(model))

    asyncio.run(service.summarize(TRANSCRIPT))
    client.message["content"] = '[{"i": 0, "text": "Bom dia"}]'
    asyncio.run(service.translate_segments([{"speaker": "A", "text": "Good morning"}]))

    assert len(client.payloads) == 2
    for payload in client.payloads:
        assert payload["messages"][-1]["content"].endswith(QWEN3_NO_THINK)


def test_other_models_get_no_qwen_switch():
    client = _Client("# Resumo")
    asyncio.run(SummaryService(client, _settings("llama3.1:8b")).summarize(TRANSCRIPT))

    assert QWEN3_NO_THINK not in _user_prompt(client)


# --- Summary and translation ---------------------------------------------------


def test_summary_never_contains_reasoning():
    client = _Client("<think>\n\n</think>\n\n# Resumo\n\nA Ana atendeu o João.")
    summary = asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))

    assert summary == "# Resumo\n\nA Ana atendeu o João."


def test_an_empty_summary_is_reported_as_such():
    client = _Client("")

    with pytest.raises(HTTPException) as excinfo:
        asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))

    assert excinfo.value.detail == (
        "Could not generate the summary: the model returned an empty answer."
    )


def test_a_translation_with_inline_reasoning_uses_only_the_answer():
    # The reasoning quotes a wrong translation before the real answer.
    client = _Client(
        '<think>Maybe [{"i": 0, "text": "Bom dia, pá"}]? No.</think>\n'
        '[{"i": 0, "text": "Bom dia"}]'
    )
    result = asyncio.run(
        SummaryService(client, _settings()).translate_segments(
            [{"speaker": "A", "text": "Good morning"}]
        )
    )

    assert result == [{"speaker": "A", "text": "Bom dia"}]


def test_an_empty_summary_is_an_error_not_a_blank_summary():
    client = _Client("", finish_reason="length", reasoning="Thinking...")

    with pytest.raises(HTTPException) as excinfo:
        asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))

    assert excinfo.value.status_code == 502
    assert "cut off" in excinfo.value.detail


def test_a_translation_cut_off_mid_reasoning_says_so():
    client = _Client("<think>Let me translate each line carefully", finish_reason="length")

    with pytest.raises(HTTPException) as excinfo:
        asyncio.run(
            SummaryService(client, _settings()).translate_segments(
                [{"speaker": "A", "text": "Good morning"}]
            )
        )

    assert excinfo.value.status_code == 502
    assert excinfo.value.detail == (
        "Could not read the translated transcript: the model's answer was cut off because "
        "it reached its output limit before finishing."
    )


# --- Summary wrapped in a code block ---------------------------------------------

FENCED_SUMMARY = """```markdown
# Resumo da Reunião

**Participantes:**
- **Yuri**
- **Restaurante**

1. **Yuri** marcou uma mesa para **nove pessoas**.

```"""


def test_a_summary_wrapped_in_a_code_block_is_unwrapped():
    # What qwen3:1.7b returned, which the UI showed as raw code.
    client = _Client(FENCED_SUMMARY)
    summary = asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))

    assert summary.startswith("# Resumo da Reunião")
    assert "```" not in summary
    assert summary.endswith("1. **Yuri** marcou uma mesa para **nove pessoas**.")


def test_code_blocks_inside_a_summary_are_kept():
    answer = "# Resumo\n\nComando referido:\n\n```\nls -la\n```\n\nFim."
    summary = asyncio.run(SummaryService(_Client(answer), _settings()).summarize(TRANSCRIPT))

    assert summary == answer


def test_cached_summaries_from_before_are_unwrapped_when_read(tmp_path):
    (tmp_path / "job1.txt").write_text(FENCED_SUMMARY, encoding="utf-8")
    settings = _settings()
    settings.summary_path = tmp_path

    cached = asyncio.run(SummaryService(_Client(""), settings).get_cached_summary("job1"))

    assert cached.startswith("# Resumo da Reunião")
    assert "```" not in cached


def test_llm_timeout_zero_means_no_limit():
    """On a CPU-only server the model may take as long as it needs (LLM_TIMEOUT=0)."""
    client = _Client("Resumo.")
    settings = _settings("llama3.1:8b")
    asyncio.run(SummaryService(client, settings).summarize(TRANSCRIPT))
    settings.llm_timeout = 0
    asyncio.run(SummaryService(client, settings).summarize(TRANSCRIPT))
    assert client.timeouts == [60.0, None]


def test_a_summary_cut_off_at_the_output_limit_says_so():
    client = _Client("# Resumo\n- ponto", finish_reason="length")
    summary = asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))
    assert summary.startswith("# Resumo")
    assert "Resumo incompleto" in summary


class _Ollama(_Client):
    """Says how many tokens it loaded the model with, once it is loaded."""

    def __init__(self, context_length, **kwargs):
        super().__init__("- nota", **kwargs)
        self.context_length, self.loaded = context_length, False

    async def get(self, url, headers=None, timeout=None):
        assert url == "http://fake-llm/api/ps"
        models = [{"name": "qwen3:1.7b", "context_length": self.context_length}]
        return SimpleNamespace(raise_for_status=lambda: None,
                               json=lambda: {"models": models if self.loaded else []})

    async def post(self, url, headers=None, json=None, timeout=None):
        if url.endswith("/api/generate"):
            self.loaded = True
            return SimpleNamespace(raise_for_status=lambda: None)
        return await super().post(url, headers, json, timeout)


def test_a_transcript_longer_than_the_context_is_summarized_in_parts():
    lines = [f"Ana: esta é a frase número {n} da nossa conversa de hoje" for n in range(600)]
    client = _Ollama(4096)
    summary = asyncio.run(SummaryService(client, _settings()).summarize("\n\n".join(lines)))

    asked = [p["messages"][-1]["content"] for p in client.payloads]
    assert len(asked) > 2
    # Every line was read once, and no request is larger than the model's context.
    for line in lines:
        assert sum(f"{line}\n" in text for text in asked) == 1
    for payload in client.payloads:
        size = sum(len(m["content"]) for m in payload["messages"])
        assert size / 3 + payload["max_tokens"] <= 4096
    assert f"Resumo feito por partes ({len(asked) - 1})" in summary


def test_a_transcript_that_fits_is_summarized_at_once():
    client = _Ollama(32768)
    summary = asyncio.run(SummaryService(client, _settings()).summarize(TRANSCRIPT))
    assert len(client.payloads) == 1 and "por partes" not in summary


def test_a_single_endless_line_is_split_too():
    parts = _split_transcript("Ana: " + "palavra " * 1000, 1000)
    assert max(map(len, parts)) <= 1000
    assert "".join(parts).replace("\n", "").split() == ("Ana: " + "palavra " * 1000).split()
