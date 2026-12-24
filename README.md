# Java изпит — тренажор

An offline, static trainer for a university Java course: exam-style questions in Bulgarian, split by topic.

- **Online / phone:** https://georgidim8.github.io/java-exam-trainer/
- **Local:** open `index.html`, or run `npm start` (Node 18+, no dependencies) and open http://localhost:3000

Answers and grades are stored only in the browser of the device you use. They do not sync between devices;
use the page "Резервно копие" to move them with a backup file.

After editing `data/topics/*.json`, run `npm run build`. Tests: `npm test`.
