import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { execFile as execFileCb } from 'node:child_process';
import { promisify } from 'node:util';
import { loadConfig } from '../dist/config.js';
import { VultrLane } from '../dist/lanes/vultr.js';
import { studioPaths } from '../dist/store/paths.js';

const execFile = promisify(execFileCb);
const cfg = loadConfig();

if (!cfg.vultrApiKey) {
  console.error('❌ VULTR_INFERENCE_API_KEY is missing');
  process.exit(1);
}

const platePath = 'c:/Users/hp/Documents/PROJECTS/frontier-studio-mcp/studio_data/films/film_heart_of_colossus/assets/locations/loc_caldera_forge/plate.png';
const plateData = await readFile(platePath);
console.log(`📸 Loaded Plate: ${platePath} (${(plateData.length / 1024).toFixed(1)} KB)`);

const lane = new VultrLane(cfg.vultrApiKey);
await lane.verifyModel();
console.log('✅ Model verified: minimax-h3 on Vultr cluster');

const prompt = `Live-action, cinematic realism, 24fps.
Picture 1 is fully referenced at 0.00s in Shot 1.
[Shot 1] 24mm (master wide): Master smith Corvus Vance slowly works the red-hot iron on the black anvil with heavy tongs. In the background, the colossal obsidian titan Ignis-Vael heaves with slow, deep, dying breaths, its fractured chest fissures pulsing amber magma light through the subterranean basalt cavern.
Camera: The camera slow technocrane vertical descent at slow speed with deep depth of field — establishing scale disparity between the smith and the ancient titan.
Cinematic Physics: Stock: kodak vision3 500t; Optics: anamorphic 2x oval bokeh; Lighting: chiaroscuro high contrast, 2800k molten key light; Atmosphere: rising volcanic steam and floating dust embers.
overall_soundscape: room tone; 32Hz deep seismic rumble, hissing steam vents, rhythmic anvil ring.
non_diegetic_music: N/A`;

console.log('🚀 Submitting 15-second video render job to Vultr MiniMax H3...');
const startTime = Date.now();

const job = await lane.submit({
  prompt,
  durationS: 15,
  aspectRatio: '16:9',
  quality: 'standard',
  firstFrame: { data: plateData, mimeType: 'image/png' },
});

console.log(`📌 Job Submitted! Job ID: ${job.jobId}`);
console.log('⏳ Polling Vultr cluster for completion (measuring exact generation time)...');

let status = 'pending';
let attempts = 0;

while (status === 'pending' || status === 'in_progress') {
  await new Promise((r) => setTimeout(r, 6000));
  attempts++;
  const st = await lane.status({ jobId: job.jobId });
  status = st.status;
  const elapsedSec = ((Date.now() - startTime) / 1000).toFixed(1);
  console.log(`⏱️ [${elapsedSec}s] Status: ${status} (Progress: ${st.progress || 0}%)`);

  if (status === 'completed') {
    console.log(`\n🎉 Job completed in ${elapsedSec}s! Downloading video artifact...`);
    const art = await lane.result({ jobId: job.jobId });
    
    const outDir = `c:/Users/hp/Documents/PROJECTS/frontier-studio-mcp/studio_data/films/film_heart_of_colossus/renders/${job.jobId}`;
    await mkdir(outDir, { recursive: true });
    
    const rawMp4 = `${outDir}/raw_15s.mp4`;
    await writeFile(rawMp4, art.data);
    console.log(`💾 Downloaded: ${rawMp4} (${(art.data.length / (1024 * 1024)).toFixed(2)} MB, Billed: $${art.costUsd})`);

    // FFmpeg Conforming: 2.39:1 scope + 48kHz audio master
    const finalMp4 = `c:/Users/hp/Documents/PROJECTS/frontier-studio-mcp/studio_data/films/film_heart_of_colossus/renders/final_15s_take.mp4`;
    console.log(`🎞️ Conforming to 2.39:1 Scope & Mastering via FFmpeg -> ${finalMp4}...`);
    
    try {
      await execFile('ffmpeg', [
        '-y',
        '-i', rawMp4,
        '-vf', 'crop=in_w:in_w/2.39,scale=1920:804:flags=lanczos,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black',
        '-c:v', 'libx264',
        '-crf', '18',
        '-preset', 'slow',
        '-c:a', 'aac',
        '-b:a', '256k',
        finalMp4
      ]);
      console.log(`✅ FINAL 15-SECOND VIDEO READY: ${finalMp4}`);
    } catch (e) {
      console.log(`FFmpeg conforming notice: ${e.message}`);
    }
    break;
  }

  if (status === 'failed' || status === 'cancelled' || status === 'expired') {
    console.error(`❌ Job ${job.jobId} failed with status: ${status}`);
    break;
  }
}
