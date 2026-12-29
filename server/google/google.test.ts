import { describe, expect, it } from 'vitest';
import { toEvent } from './client';
import { parseClient, seal, unseal } from './config';

const client = { id: '123-abc.apps.googleusercontent.com', secret: 'GOCSPX-a_b-c' };

describe('the two values from Google', () => {
  it('are found in two lines and in the downloaded file', () => {
    expect(parseClient(`הסבר בעברית\r\n${client.id}\r\n ${client.secret} \r\n`)).toEqual(client);
    expect(parseClient(JSON.stringify({ web: { client_id: client.id, client_secret: client.secret } }))).toEqual(client);
  });
  it('one alone is not enough', () => {
    expect(parseClient(client.id)).toBeNull();
    expect(parseClient('')).toBeNull();
  });
});

it('a sealed permission opens only for its user, with the same secret', () => {
  const sealed = seal(client, 'calendar:a', 'refresh');
  expect(sealed).not.toContain('refresh');
  expect(unseal(client, 'calendar:a', sealed)).toBe('refresh');
  expect(unseal(client, 'calendar:b', sealed)).toBeNull();
  expect(unseal({ ...client, secret: 'GOCSPX-other' }, 'calendar:a', sealed)).toBeNull();
  expect(unseal(client, 'calendar:a', 'x')).toBeNull();
});

describe('an event as Google returns it', () => {
  it('hours keep their moment, whatever the offset; a whole day ends on its last day', () => {
    expect(toEvent({ summary: ' פגישה ', start: { dateTime: '2027-03-26T09:00:00+03:00' }, end: { dateTime: '2027-03-26T10:00:00+03:00' } })).toEqual({
      title: 'פגישה', free: false, start_date: null, end_date: null, starts_at: '2027-03-26T06:00:00.000Z', ends_at: '2027-03-26T07:00:00.000Z',
    });
    expect(toEvent({ summary: 'חופש', transparency: 'transparent', start: { date: '2027-01-05' }, end: { date: '2027-01-07' } })).toMatchObject({ free: true, start_date: '2027-01-05', end_date: '2027-01-06', starts_at: null });
  });
  it('without a name it still appears; declined, cancelled and broken ones do not', () => {
    const at = { start: { date: '2027-01-05' }, end: { date: '2027-01-06' } };
    expect(toEvent(at)?.title).toBe('אירוע בלי שם');
    expect(toEvent({ ...at, attendees: [{ self: true, responseStatus: 'declined' }] })).toBeNull();
    expect(toEvent({ ...at, status: 'cancelled' })).toBeNull();
    expect(toEvent({ ...at, eventType: 'workingLocation' })).toBeNull();
    expect(toEvent({ summary: 'x' })).toBeNull();
  });
});
