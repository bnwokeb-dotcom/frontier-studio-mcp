# ViduxTool blueprint and build priorities

**Product decision brief · 23 November 2026**

A creator chooses a production toolkit, supplies a brief or source footage, selects a supported model where generation is needed, approves the credit estimate, and receives a finished video they can review, revise, and export. A remote agent should be able to run the same job through MCP. The studio needs two production paths. One generates original material shot by shot. The other edits existing footage and keeps the source timing, speech, and subject in frame.

## Original documents

| Read this for | Recovered Gemini document |
|---|---|
| The six toolkits, skills inventory, motion engine, and deliverables | [Master video toolkits and motion graphics architecture](originals/master_video_toolkits_and_motion_graphics_architecture.md) |
| Customer workflow, model selection, wallet, API, batch jobs, and callbacks | [ViduxTool SaaS blueprint](originals/viduxtool_saas_architecture_and_skills_upgrade_blueprint.md) |
| The autonomous producer, generative and editing paths, Cloudflare storage and playback | [Autonomous video factory](originals/ultimate_autonomous_video_factory_architecture.md) |
| Shortcomings the session identified in its own plans | [Filmmaking gap analysis](originals/adversarial_critique_industry_filmmaking_gap_analysis.md) |
| Cast relationships, dialogue coverage, geography, and continuity between episodes | [Episodic skit manifesto](originals/deep_episodic_skit_production_manifesto.md) |
| Ingestion, highlight selection, vertical reframing, captions, trimming, and export | [Clipping studio study](originals/gta6_clipping_studio_20_repos_mastery.md) |
| Skills selected from AI Century and their proposed upgrades | [Skills audit](originals/aicentury_skills_audit_and_upgrade_blueprint.md) |
| Editorial interchange, color, vision checks, soundstage, and model routing | [Advanced production platform](originals/hollywood_grade_advanced_production_platform_blueprint.md) |
| Studio components, production assets, and technical architecture | [Industry-standard production architecture](originals/industry_standard_production_architecture.md) |
| Seven production tiers, Docker/MCP hosting, budgets, and delivery verification | [Frontier Studio production blueprint](originals/topnotch_production_blueprint.md) |

The ten originals are byte-for-byte copies from Gemini session `df960326-cecd-4139-8f3e-f99c5103c205`. The session's provider names, prices, forecasts, inventory counts, and statements of completion are historical claims. The implementation findings below refer to [GitHub revision ddff031](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/tree/ddff031d21cdba1f81cfff3ed64ba9acfd0b1443). The proposed acceptance checks are my synthesis.

## What a customer should receive from each toolkit

| Toolkit | Input and production behavior | Evidence that the job delivered |
|---|---|---|
| Motion graphics and talking-head editing | Take a recording and a visual style. Transcribe speech, cut pauses and retakes, align kinetic type to spoken words, animate lower thirds and charts with spring motion and audio cues. The plan calls for 62 style presets and a frame-based renderer. | Play the edited recording. Import a transparent WebM or ProRes 4444 overlay onto a different background. Captions should still align after a cut. |
| Episodic skits | Turn an episode brief and returning cast into a wide establishing shot, dialogue coverage, a reaction, and a payoff. Preserve voice, wardrobe, character position, and eyelines. Reuse the previous take’s last frame when action continues. | Review a multi-shot scene with two distinguishable voices, readable reaction timing, stable screen direction, and a returning cast that can be reused in the next episode. |
| UGC and e-commerce ads | Start with a product, references, audience, pain point, offer, and CTA. Plan a hook in the first three seconds, the problem, a product demonstration, supporting proof, and the CTA. Combine presenter footage, packshots, B-roll, captions, and brand graphics. | Play the ad. The product matches the references, the offer matches the brief, any proof comes from supplied material, and the CTA is visible and audible where intended. |
| Faceless 3D explainers | Turn a topic and script into narrated scenes. Use spatial geometry and a planned camera path for cutaways, macro transitions, or maps, with generative imagery where appropriate. The source inventory includes six visual formats ranging from Deep Dive 3D to Paper Atlas. | Review the explanation against the script. The cutaway or diagram depicts what the narrator describes at that moment, and captions stay aligned with the narration. |
| Stream clipping and repurposing | Take a long VOD. Rank candidate moments using transcript, audio, and chat when available. Trim dead time, track the speaker and action through the actual frames, compose a vertical crop or split layout, and add word-timed captions. | Download a playable 9:16 clip. Review a section where the subject moves or the active speaker changes. The key action remains visible and the subtitles follow the edited audio. |
| Cinematic directing and finishing | Start with a script, cast, era, locations, and look references. Build character sheets and boards, lock scene geography, plan coverage, distinguish continuous shots from intentional cuts, repair rejected takes, and mix separate dialogue, effects, and music stems. | Play the rough cut, approve or reject individual takes, and open an editable timeline with relinkable media and stems. The plans name OTIO, FCPXML, and EDL as interchange formats. |

## What the shared platform must do

1. **Take the job.** Authenticate the customer, persist their project and assets, expose the applicable toolkits, and show the actual model capabilities, estimated cost, and delivery format before starting. Use the same project and job identity for the web app, API, and remote MCP clients.
2. **Produce the work.** A background worker plans shots or edit decisions, dispatches real provider or local media jobs, records provider IDs, and resumes after interruption. Independent shots can run in parallel. A continuous shot waits for its predecessor’s approved tail frame. The session also requested Google Flow web access for storyboard images, AI Studio web access for reference voices, and Vultr for animation.
3. **Review and repair.** Inspect the rendered media for technical faults and compare character, product, voice, and spatial continuity against references. Record the result per take. Support timecoded feedback, bounded retries, and director approval before final assembly. The later critique also calls for color-managed intermediates, moving-subject reframing, and separate 48 kHz stems.
4. **Account for the work.** Reserve platform credits against the job, settle against observed usage, and release the reservation on failure. Preserve balances and transactions across restarts. The session proposed OmniFlash 1.2, MiniMax H3 and Kling 4 as selectable options, and also discussed Veo and local FFmpeg/Chromium. Provider identity, availability, permissions, pricing, and output limits need verification before those choices are offered.
5. **Deliver the files.** Execute assembly, open and validate the resulting media, upload it, verify it can be read back, and expose playback, download, and the job’s final bill. The Cloudflare design assigns Workers and Queues to job coordination, R2 to files, and Stream to review playback. A callback should identify the completed job and its verified outputs.

## What the current implementation establishes

The repository has concrete starting points. Its UGC and ensemble-skit code compiles production plans. Its motion code computes caption frames and compositing recipes. Its clipping code scores supplied highlight signals, calculates crop positions, and emits an FFmpeg command. The command currently uses the first crop position. The source archive contains the faceless-shorts engine. Each still needs a verified route from customer input to its own delivered media. [UGC](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/ugc/ad_engine.ts) · [Skits](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/narrative/ensemble_skit.ts) · [Motion](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/motion/spring_compositor.ts) · [Clipping](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/clipping/pipeline.ts)

The prior deployment audit found identical HTML on GitHub and the VPS. The SaaS job handler reserves credits and returns a queued job ID without dispatching the prompt. In an isolated one-shot run with paid generation disabled, the harness reported completion and a passing quality check. The timeline existed, the manifest named a placeholder, and the reported MP4 was absent. The R2 adapter constructs an object URL without uploading the file. These are the first shared failures to address. [Job creation](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/saas/viduxtool.ts#L326-L349) · [Production report](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/harness/runner.ts#L137-L176) · [R2 adapter](https://github.com/bnwokeb-dotcom/frontier-studio-mcp/blob/ddff031/src/storage/r2.ts#L38-L68)

## Recommended build order

1. **Make completion truthful.** Reuse the failing one-shot example. Missing footage, a failed encode, or an unreadable stored object must keep the job out of the completed state. A completion test should retrieve and decode the actual video.
2. **Prove the editing path with one stream clip.** Start with a supplied source video containing a moving subject and speech. Produce one captioned vertical clip through the customer-facing workflow. Reopen the project, play the stored result, and verify the credit transaction. This exercises the common platform without depending on a paid generation model.
3. **Prove the generation path with one product ad.** Use the existing five-beat planner, one verified model, product references, and a fixed budget. Dispatch real takes, record provider usage, finish the audio and overlays, and deliver the ad. Exercise a failed job and a retry to verify refunds and prevent duplicate charges.
4. **Expand against the six toolkit checks above.** Add dedicated motion and explainer outputs, then recurring cast, cross-shot continuity, director review, and relinkable professional timelines. Expose a toolkit as available once its customer workflow produces the promised files.
