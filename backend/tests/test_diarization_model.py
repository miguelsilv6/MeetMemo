"""
The diarization model chosen in the admin panel: only allowlisted models
(plus the env's) can be chosen, one model is kept per process and reused
by every audio, switching loads the new one before releasing the old one, a
model that cannot be loaded leaves the current one in place with an error
that says what to do, and each diarization records the model that made it.
The models are PyAnnote pipelines or NVIDIA's Nemotron 3 Diarization (loaded
through Transformers, with no setting for the number of speakers).

torch, torchaudio and pyannote are replaced by fakes: the test dependencies
do not include them.
"""
import asyncio
import importlib
import sys
from types import ModuleType, SimpleNamespace

import pytest
from runtime_settings import DIARIZATION_MODELS, allowed_diarization_models
from services.runtime_settings_service import RuntimeSettingsService

V31, COMMUNITY, NEMOTRON = DIARIZATION_MODELS


# --- Allowlist ------------------------------------------------------------------


def test_only_known_pipelines_and_the_envs_can_be_chosen():
    assert NEMOTRON == "nvidia/Nemotron-3-Diarization"
    assert allowed_diarization_models(V31) == [V31, COMMUNITY, NEMOTRON]
    assert allowed_diarization_models("my-org/diarization") == [V31, COMMUNITY, NEMOTRON,
                                                                "my-org/diarization"]
    assert allowed_diarization_models(None) == [V31, COMMUNITY, NEMOTRON]


class _Repo:
    def __init__(self, stored=None):
        self.stored = stored
        self.saved = None

    async def get_runtime_settings(self):
        return self.stored

    async def save_runtime_settings(self, values, actor, changes):
        self.saved = (values, actor, changes)


def _service(stored=None, env_model=COMMUNITY):
    settings = SimpleNamespace(whisper_model_name="large-v3", job_retention_hours=12,
                               pyannote_model_name=env_model)
    return RuntimeSettingsService(settings, _Repo(stored))


def test_the_default_is_the_envs_pipeline_and_a_choice_is_saved_and_audited():
    service = _service()
    current = asyncio.run(service.get())
    assert current.diarization_model == COMMUNITY  # PYANNOTE_MODEL_NAME / the profile

    changed = asyncio.run(service.update(current.model_copy(update={"diarization_model": V31}),
                                         "admin"))
    assert changed == ["diarization_model"]
    _, actor, changes = service.repo.saved
    assert (actor, changes) == ("admin", [("diarization_model", COMMUNITY, V31)])


def test_the_admin_can_make_nemotron_the_default_for_the_next_audios():
    service = _service()
    current = asyncio.run(service.get())

    changed = asyncio.run(service.update(
        current.model_copy(update={"diarization_model": NEMOTRON}), "admin"))

    assert changed == ["diarization_model"]
    values, _, changes = service.repo.saved
    assert values["diarization_model"] == NEMOTRON
    assert changes == [("diarization_model", COMMUNITY, NEMOTRON)]
    # Saved, it is what the next audio uses.
    again = _service(stored=values)
    assert asyncio.run(again.get()).diarization_model == NEMOTRON


def test_an_unknown_pipeline_is_refused_and_a_stale_one_falls_back():
    service = _service()
    current = asyncio.run(service.get())
    with pytest.raises(ValueError, match="diarization"):
        asyncio.run(service.update(
            current.model_copy(update={"diarization_model": "evil/repo"}), "admin"))

    stale = _service(stored={"diarization_model": "removed/model"})
    assert asyncio.run(stale.get()).diarization_model == COMMUNITY


# --- Loading and switching pipelines --------------------------------------------


class _FakePipeline:
    instances = []

    def __init__(self, name):
        self.name = name
        self.device = None
        _FakePipeline.instances.append(self)

    @classmethod
    def from_pretrained(cls, name, token=None):
        if name in _FakePipeline.failing:
            raise OSError("401 Client Error: gated repo")
        return cls(name)

    def to(self, device):
        self.device = device
        return self

    def __call__(self, audio, **options):
        self.options = options
        turn = SimpleNamespace(start=0.0, end=1.5)
        annotation = SimpleNamespace(itertracks=lambda yield_label: [(turn, None, "SPEAKER_00")])
        return SimpleNamespace(speaker_diarization=annotation)


class _FakeTransformersModel:
    """What transformers' Auto classes load, for NemotronDiarizer.load."""

    def __init__(self, name):
        self.name = name
        self.device = None

    def to(self, device):
        self.device = device
        return self

    def eval(self):
        return self


class _FakeAutoModel:
    @classmethod
    def from_pretrained(cls, name, token=None):
        if name in _FakePipeline.failing:
            raise OSError("no connection")
        return _FakeTransformersModel(name)


class _FakeAutoProcessor:
    @classmethod
    def from_pretrained(cls, name, token=None):
        return SimpleNamespace(name=name, token=token)


@pytest.fixture(name="diarization")
def _diarization_module(monkeypatch):
    """services.diarization_service imported against fake torch/torchaudio/pyannote."""
    torch = ModuleType("torch")
    torch.device = lambda name: f"device:{name}"
    torch.get_num_threads = lambda: 4
    torch.cuda = SimpleNamespace(is_available=lambda: False, empty_cache=lambda: None)
    torchaudio = ModuleType("torchaudio")
    torchaudio.load = lambda path: ("waveform", 16000)
    pyannote = ModuleType("pyannote")
    pyannote_audio = ModuleType("pyannote.audio")
    pyannote_audio.Pipeline = _FakePipeline
    transformers = ModuleType("transformers")
    transformers.AutoModelForAudioFrameClassification = _FakeAutoModel
    transformers.AutoProcessor = _FakeAutoProcessor
    for name, module in (("torch", torch), ("torchaudio", torchaudio),
                         ("pyannote", pyannote), ("pyannote.audio", pyannote_audio),
                         ("transformers", transformers)):
        monkeypatch.setitem(sys.modules, name, module)
    monkeypatch.delitem(sys.modules, "services.diarization_service", raising=False)
    module = importlib.import_module("services.diarization_service")
    _FakePipeline.instances = []
    _FakePipeline.failing = set()
    yield module
    monkeypatch.delitem(sys.modules, "services.diarization_service", raising=False)


def _make(module, job_repo=None):
    settings = SimpleNamespace(pyannote_model_name=V31, hf_token="hf", device="cpu")
    return module.DiarizationService(settings, job_repo)


def test_one_pipeline_is_shared_by_every_request(diarization):
    first = _make(diarization).get_pipeline(V31)
    again = _make(diarization).get_pipeline(V31)  # another request's service

    assert first is again
    assert len(_FakePipeline.instances) == 1
    assert first.device == "device:cpu"
    assert _make(diarization).get_pipeline() is first  # None: the env's model


def test_switching_loads_the_new_pipeline_and_releases_the_old(diarization):
    old = _make(diarization).get_pipeline(V31)
    new = _make(diarization).get_pipeline(COMMUNITY)

    assert (old.name, new.name) == (V31, COMMUNITY)
    assert diarization._loaded_pipeline == (COMMUNITY, new)  # pylint: disable=protected-access


def test_a_pipeline_that_cannot_load_leaves_the_current_one(diarization):
    current = _make(diarization).get_pipeline(V31)
    _FakePipeline.failing.add(COMMUNITY)

    with pytest.raises(diarization.DiarizationModelError) as error:
        _make(diarization).get_pipeline(COMMUNITY)

    assert "accept its conditions on Hugging Face".lower() in str(error.value).lower()
    assert f"https://huggingface.co/{COMMUNITY}" in str(error.value)
    assert _make(diarization).get_pipeline(V31) is current
    assert len(_FakePipeline.instances) == 1


class _JobRepo:
    def __init__(self, transcription=None):
        self.saved = None
        self.states = []
        self.transcription = transcription

    async def get_transcription(self, job_uuid):
        return self.transcription

    async def update_workflow_state(self, job_uuid, state, progress, step_model=None):
        self.states.append(state)

    async def update_step_progress(self, job_uuid, progress):
        pass

    async def save_diarization(self, job_uuid, data):
        self.saved = data


def test_each_diarization_records_the_model_that_made_it(diarization):
    repo = _JobRepo()
    data = asyncio.run(_make(diarization, repo).diarize("job", "call.wav", COMMUNITY))

    assert data["model"] == COMMUNITY
    assert data["segments"] == [{"start": 0.0, "end": 1.5, "speaker": "SPEAKER_00"}]
    assert repo.saved == data
    assert repo.states[-1] == "diarized"


def test_a_model_that_cannot_load_fails_the_audio_with_the_reason(diarization, monkeypatch):
    errors = []

    async def update_error(job_uuid, message):
        errors.append(message)

    monkeypatch.setattr(diarization, "update_error", update_error)
    _FakePipeline.failing.add(COMMUNITY)
    repo = _JobRepo()

    with pytest.raises(diarization.DiarizationModelError):
        asyncio.run(_make(diarization, repo).diarize("job", "call.wav", COMMUNITY))

    assert repo.states[-1] == "error"
    assert "Hugging Face" in errors[0]


def test_the_video_memory_goes_back_to_the_gpu_after_each_audio(diarization, monkeypatch):
    released = []
    monkeypatch.setattr(diarization.torch, "cuda", SimpleNamespace(
        is_available=lambda: True, empty_cache=lambda: released.append(True)))

    async def update_error(job_uuid, message):
        pass

    monkeypatch.setattr(diarization, "update_error", update_error)
    service = _make(diarization, _JobRepo())
    asyncio.run(service.diarize("job", "call.wav", COMMUNITY))
    assert released == [True]

    # Also when it fails: that is when the memory may have run out.
    def fail(self, audio, **options):
        raise RuntimeError("out of memory")

    monkeypatch.setattr(_FakePipeline, "__call__", fail)
    with pytest.raises(RuntimeError):
        asyncio.run(service.diarize("job", "call.wav", COMMUNITY))
    assert released == [True, True]


@pytest.mark.parametrize("free, reserved, share", [
    (14, 4, (18 - 2.4) / 24),  # a tenth of the card stays free
    (1, 2, 1.5 / 24),  # almost full: half of what is left
])
def test_diarization_never_fills_the_graphics_card(diarization, monkeypatch, free, reserved, share):
    gib, limits = 1024**3, []
    monkeypatch.setattr(diarization.torch, "cuda", SimpleNamespace(
        is_available=lambda: True, empty_cache=lambda: None,
        mem_get_info=lambda device: (free * gib, 24 * gib),
        memory_reserved=lambda device: reserved * gib,
        set_per_process_memory_fraction=lambda value, device: limits.append((value, device))))
    service = _make(diarization, _JobRepo())
    service.settings.device = "cuda:0"

    asyncio.run(service.diarize("job", "call.wav", COMMUNITY))
    assert limits == [(pytest.approx(share), 0)]


def test_a_call_transcribed_per_channel_takes_its_speakers_from_the_channels(diarization):
    repo = _JobRepo({"channel_mode": "split", "segments": [
        {"start": 0.0, "end": 2.0, "text": " Estou?", "speaker": "SPEAKER_00"},
        {"start": 2.5, "end": 4.0, "text": " Sim.", "speaker": "SPEAKER_01"},
    ]})

    data = asyncio.run(_make(diarization, repo).diarize("job", "call.wav", COMMUNITY))

    assert data == {"model": "channels", "segments": [
        {"start": 0.0, "end": 2.0, "speaker": "SPEAKER_00"},
        {"start": 2.5, "end": 4.0, "speaker": "SPEAKER_01"},
    ]}
    assert _FakePipeline.instances == []  # pyannote was not loaded
    assert repo.saved == data and repo.states[-1] == "diarized"


def test_the_number_of_speakers_given_at_upload_reaches_pyannote(diarization):
    service = _make(diarization, _JobRepo())

    asyncio.run(service.diarize("job", "call.wav", COMMUNITY, 3))
    pipeline = service.get_pipeline(COMMUNITY)
    assert pipeline.options == {"num_speakers": 3}

    asyncio.run(service.diarize("job", "call.wav", COMMUNITY))  # not given: pyannote decides
    assert pipeline.options == {}


# --- Nemotron 3 Diarization -----------------------------------------------------


@pytest.fixture(name="nemotron")
def _nemotron_module(diarization, monkeypatch):
    """The service with the Nemotron model's inference replaced: turns it 'hears'."""
    heard = []

    class _Heard(diarization.NemotronDiarizer):
        def diarize(self, waveform, sample_rate):
            heard.append((waveform, sample_rate))
            return [(0.0, 2.0, "SPEAKER_00"), (1.5, 4.0, "SPEAKER_01")]

    monkeypatch.setattr(diarization, "NemotronDiarizer", _Heard)
    diarization.heard = heard
    return diarization


def test_nemotron_is_loaded_through_transformers_not_pyannote(nemotron):
    service = _make(nemotron)

    model = service.get_pipeline(NEMOTRON)

    assert isinstance(model, nemotron.NemotronDiarizer)
    assert model.model.name == NEMOTRON and model.model.device == "device:cpu"
    assert model.processor.token == "hf"
    assert _FakePipeline.instances == []  # no pyannote pipeline was loaded
    assert _make(nemotron).get_pipeline(NEMOTRON) is model  # shared by every request


def test_switching_between_pyannote_and_nemotron_releases_the_old_one(nemotron):
    pyannote = _make(nemotron).get_pipeline(COMMUNITY)
    nemo = _make(nemotron).get_pipeline(NEMOTRON)
    assert nemotron._loaded_pipeline == (NEMOTRON, nemo)  # pylint: disable=protected-access

    back = _make(nemotron).get_pipeline(COMMUNITY)
    assert back is not pyannote  # the old pipeline was released: loaded again
    assert nemotron._loaded_pipeline == (COMMUNITY, back)  # pylint: disable=protected-access


def test_nemotron_that_cannot_load_leaves_the_current_model_and_says_what_to_do(nemotron):
    current = _make(nemotron).get_pipeline(V31)
    _FakePipeline.failing.add(NEMOTRON)

    with pytest.raises(nemotron.DiarizationModelError) as error:
        _make(nemotron).get_pipeline(NEMOTRON)

    message = str(error.value)
    assert f"https://huggingface.co/{NEMOTRON}" in message
    assert "transformers is 5.18 or newer" in message
    assert "accept its conditions" not in message.lower()  # not a gated pyannote model
    assert _make(nemotron).get_pipeline(V31) is current


def test_a_diarization_with_nemotron_records_its_turns_and_model(nemotron):
    repo = _JobRepo()
    # Three speakers asked for at upload: this model has no such setting.
    data = asyncio.run(_make(nemotron, repo).diarize("job", "call.wav", NEMOTRON, 3))

    assert data == {"model": NEMOTRON, "segments": [
        {"start": 0.0, "end": 2.0, "speaker": "SPEAKER_00"},
        {"start": 1.5, "end": 4.0, "speaker": "SPEAKER_01"},  # overlapping speech kept
    ]}
    assert repo.saved == data and repo.states[-1] == "diarized"
    assert nemotron.heard == [("waveform", 16000)]  # the audio as loaded: it makes it mono
    assert _FakePipeline.instances == []


def test_a_call_split_by_channel_does_not_load_nemotron_either(nemotron):
    repo = _JobRepo({"channel_mode": "split", "segments": [
        {"start": 0.0, "end": 2.0, "text": " Estou?", "speaker": "SPEAKER_00"}]})

    data = asyncio.run(_make(nemotron, repo).diarize("job", "call.wav", NEMOTRON))

    assert data["model"] == "channels"
    assert nemotron.heard == []
    assert nemotron._loaded_pipeline is None  # pylint: disable=protected-access
