// Stands in for Gemini, so the tests are free and always get the same answers. What it returns depends on words in the text.
import { createServer } from 'node:http';

const item = (x) => ({ kind: 'task', category: null, day: null, time: null, due_day: null, due_time: null, urgency: null, ...x });
const nextDay = (day) => new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

function answer({ now, text, answers }) {
  if (text.includes('סתם')) return { items: [], questions: [] };
  if (text.includes('הדבר ההוא'))
    return answers
      ? { items: [item({ title: 'להחזיר ספר לספרייה', quote: answers[0].answer })], questions: [] }
      : { items: [], questions: ['מה הכוונה ב״הדבר ההוא״?'] };
  return {
    items: [
      item({ title: 'תור לרופא שיניים', category: 'בריאות וכושר', day: nextDay(now.date), time: '10:00', quote: 'מחר ב-10 רופא שיניים' }),
      item({ title: 'לקנות מתנה לאמא', category: 'משפחה וחברים', urgency: 3, quote: 'לקנות מתנה לאמא, דחוף' }),
      item({ title: 'לקנות חלב', quote: 'לקנות את החלב' }),
      item({ title: 'לטוס לירח', quote: 'לטוס לירח מחר' }), // not in the text: the server must drop it
      item({ kind: 'note', title: 'אולי ללמוד גיטרה', quote: 'אולי ללמוד גיטרה' }),
    ],
    questions: [],
  };
}

export function startFakeAi(port) {
  createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => (raw += d));
    req.on('end', () => {
      const input = JSON.parse(JSON.parse(raw).input);
      const send = (status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body));
      if (input.text.includes('עמוס')) return send(429, { error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } });
      const text = input.text.includes('מקולקל') ? 'לא JSON' : JSON.stringify(answer(input));
      const reply = () =>
        send(200, {
          id: 'fake',
          status: 'completed',
          steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
          usage: { total_input_tokens: 900, total_output_tokens: 300, total_thought_tokens: 100 },
        });
      if (input.text.includes('לאט')) setTimeout(reply, 4000);
      else reply();
    });
  }).listen(port, '127.0.0.1');
}
