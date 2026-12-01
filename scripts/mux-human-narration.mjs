// Muxes a human-recorded voiceover track (M4A/WAV/MP3) with the 1080p silent demo
// while strictly checking Devpost's < 120s official duration requirement.
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';

const audioPath = process.argv[2];
const outPath = process.argv[3] || path.resolve(import.meta.dirname, '..', '..', '..', 'materials', 'meridian_mesh_demo_narrated_1080p.mp4');
const videoPath = path.resolve(import.meta.dirname, '..', '..', '..', 'materials', 'meridian_mesh_demo_silent_1080p.mp4');

if (!audioPath || !existsSync(audioPath)) {
  console.error('Usage: node scripts/mux-human-narration.mjs <human-voice.(m4a|wav|mp3)> [output.mp4]');
  process.exit(2);
}
if (!existsSync(videoPath)) {
  console.error(`Missing silent video master: ${videoPath}`);
  process.exit(1);
}

execFileSync(
  'ffmpeg',
  [
    '-y',
    '-i',
    videoPath,
    '-i',
    audioPath,
    '-c:v',
    'copy',
    '-c:a',
    'aac',
    '-b:a',
    '192k',
    '-map',
    '0:v:0',
    '-map',
    '1:a:0',
    '-shortest',
    '-movflags',
    '+faststart',
    outPath,
  ],
  { stdio: 'inherit' }
);

const probe = JSON.parse(
  execFileSync('ffprobe', ['-v', 'quiet', '-print_format', 'json', '-show_format', outPath], {
    encoding: 'utf8',
  })
);
const duration = Number(probe.format.duration);
if (duration >= 120) {
  throw new Error(`Narrated video is ${duration.toFixed(1)}s, exceeding Devpost's < 2 minute limit!`);
}
console.log(`Muxed human-narrated 1080p MP4 (${duration.toFixed(1)}s < 120s): ${outPath}`);
