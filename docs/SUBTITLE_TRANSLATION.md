# Subtitle translation

AniManga can translate an existing text subtitle track into Spanish using a ChatGPT subscription, Cohere, or a local Ollama model. It does not transcribe audio. Existing Spanish tracks and external subtitle search remain separate choices.

Open **Settings → Anime → Subtitle translation** to select a provider. Save the preferences, then choose a source track from an episode's subtitle menu or the subtitle batch dialog. The same selection applies to anime and cinema, including embedded and downloaded source subtitles. Ready-made Spanish subtitles do not require a translation model.

## Providers

| Provider | Configuration | Execution |
|---|---|---|
| ChatGPT / Codex | Codex CLI installed and signed in on the backend host | Default `gpt-6-luna`, reasoning `max`, blocks of up to 50 events, continuous queue with six shared permits |
| Cohere | API key and model name | Default `north-small-translate-1.0`, blocks of up to 20 events, one request at a time with a minimum interval between requests |
| Ollama | Local server URL and downloaded model | Default `qwen2.5:14b`, blocks of up to 20 events, one local translation job at a time |

The provider is explicit. Exhausting a quota or losing a connection produces an error; it never silently switches to another provider or a paid OpenAI API key. Cloud requests consume the selected account's allowance and remain subject to that service's terms. A subscription is not unlimited access.

### ChatGPT subscription

Install Codex CLI on the machine running the Python backend. For a backend running in WSL, install and sign in inside that WSL environment. The connector has been validated with Codex CLI 0.166.0 and requires non-interactive execution, structured output and ephemeral sessions.

Use **Connect ChatGPT** in Settings to authorize through the official device flow. An existing CLI session is detected automatically. A browser session alone is not a CLI authorization. The app does not store a ChatGPT password or copy OAuth credentials into its configuration database.

Codex requests force ChatGPT authentication, exclude API keys and secret environment variables, ignore user/project instructions, use a temporary working directory and a read-only sandbox, and disable shell commands, connected apps and web search. A response that reports unexpected tool execution is discarded. Temporary request files are removed after execution.

Official references: [Codex authentication](https://learn.chatgpt.com/docs/auth), [non-interactive execution](https://learn.chatgpt.com/docs/non-interactive-mode), [configuration](https://learn.chatgpt.com/docs/config-file/config-reference).

### Cohere

Paste the key in its password field. The key is stored through AniManga's existing local secret store, omitted from synchronized profiles and never returned to the browser. Leaving the field blank preserves the configured key. API account limits and billing depend on the key and plan; the application does not upgrade the account or route around a quota.

Requests use the official [Cohere Chat v2 endpoint](https://docs.cohere.com/reference/chat). Rate limits return a visible error rather than triggering unlimited retries.

### Ollama

Keep the server reachable at the configured URL and download the selected model in advance. The local path retains model preloading/unloading and the existing `OLLAMA_BATCH_PAUSE_SECS` interval. Canceling stops subsequent batches; an HTTP request already being processed can finish before local resources are released.

## Prompt and context

**Prompt and options** contains the shared translation instructions, a reset control, optional context/glossary and provider-specific model names. The recommended prompt covers neutral Latin American Spanish, honorifics, school hierarchies, colloquial language, names, fictional terminology, semantic fidelity and subtitle concision. Cultural terms are interpreted in context; they are not an instruction to invent Japanese words absent from the source.

Each translation job freezes its provider, model, prompt and credentials at creation. A subtitle batch freezes that selection for its child episodes. Changing Settings affects later work. The work title, neighboring source dialogue and event durations provide additional context without querying external metadata for each block.

The editable instructions are separate from mandatory output rules. AniManga always appends the ID/JSON and formatting protocol. Changing the prompt cannot disable the format validator. Model reasoning and prompt instructions still cannot guarantee perfect translations; review contextual terminology when necessary.

## Pipeline and safeguards

```mermaid
flowchart LR
    A[Source track] --> B[Extract text and immutable times]
    B --> C[Protect formatting and prepare context]
    C --> D{Selected provider}
    D --> E[Codex continuous queue]
    D --> F[Cohere]
    D --> G[Ollama]
    E --> H[Validate IDs, formatting and correspondence]
    F --> H
    G --> H
    H --> I[Restore original event order and styling]
    I --> J[Publish Spanish subtitle]
```

- Times and ASS event metadata are reconstructed from the original track, never generated by the model.
- ASS overrides, inline emphasis, HTML formatting and line breaks are protected with reversible markers. Drawings and nonlinguistic effects bypass translation. Highly fragmented animated lettering is preserved rather than translated character by character.
- Only overlapping animation frames with equivalent text can share a translation. Repeated dialogue at different times remains independent.
- Blocks are presented in chronological order. Context comes from eligible text events, not vector drawing coordinates.
- Validation rejects missing, duplicate or reordered IDs, lost or invented markers, unexpected formatting, empty translations and line breaks moved to an empty segment. Failed lines receive a bounded format rescue. Existing correspondence checks also detect suspicious shifts or excessive untranslated dialogue.
- Six Codex permits are shared across jobs, rather than six independent requests per episode. Available workers take the next block without waiting for a complete wave.
- Cancellation stops queued work and terminates active Codex processes. The output is not published if validation or translation fails. An existing subtitle stays intact on failure.
- The existing publication mechanism remains in use: an atomic Spanish sidecar by default; optional container embedding follows the application's existing configuration. Successful replacement follows the existing Spanish-track replacement policy.

Progress reports the selected model and completed/total text groups through the existing subtitle activity system. The Settings sample test saves the current preferences and translates up to eight short lines before committing to an episode.

## Code boundaries

- `translation_settings.py`: validated preferences, public configuration, Codex session authorization and sample tests.
- `translation_providers.py`: provider transports, authentication restrictions, shared request limits and cancellable Codex subprocesses.
- `subtitle_translation.py`: reversible formatting, temporal grouping, continuous scheduling and response validation.
- `subtitle.py`: track extraction, file-use guard, local GPU lifecycle, final reconstruction and publication.
- `subtitle_batch.py`: serial episode processing with frozen translation preferences.
- `TranslationSettingsCard.vue`: provider selection, connection state, editable instructions and sample results.

The transport and queue contracts are tested without network or GPU inference. Worker integration tests exercise extraction and sidecar publication with a synthetic video, including preservation of the video bytes and previous subtitle on failure. Live samples validate subscription and Cohere connectivity separately from those tests.

## Managing episodes and background work

The **Subtitles** control in anime and cinema opens the existing preparation workflow and displays the current job's progress. Anime's additional menu retains the Spanish-subtitle availability lookup. The panel shows the selected provider, a single action selector, episode selection and per-episode source overrides; replacement controls remain available separately.

Closing the panel or navigating to another view does not cancel work. The panel, Activity drawer and full Activity screen follow the same aggregate status stream. A job can be reopened from its series control or either Activity surface without starting another scan or translation. Completion notifications remain active while the panel is closed. A connection failure is reported as a tracking failure, not as proof that the backend stopped.

The running panel shows only the selected episodes and the provider frozen at job creation. Per-episode errors retain their actual messages. The stop menu supports finishing the current episode or canceling immediately; completed episodes are preserved. Restarting the backend still interrupts an unfinished job and records it as interrupted rather than silently restarting it.

## Translation consistency and karaoke preservation

The shared default prompt favors consistent recurring names and nicknames, preserves who performs or receives an action, and requests concise idiomatic phrasing. A series glossary takes precedence over an inferred name. Each job still freezes its settings; custom prompts remain user-owned, and the default changes do not retroactively rewrite completed subtitles. Terminology across separately translated episodes requires a shared glossary for a reliable canonical spelling.

The shared queue preserves ASS layers explicitly labeled Romaji/Romanji, Kanji, Kana, Hiragana or Katakana before contacting any provider. These layers carry Japanese lyrics whose syllables must remain aligned with karaoke tags. English lyric layers remain translatable, as does Japanese dialogue in ordinary dialogue styles. Unlabeled karaoke still relies on the existing animated-lettering filter; identifying every fansub naming convention is not guaranteed. Regression tests verify that excluded layers are unchanged and absent from provider requests.
