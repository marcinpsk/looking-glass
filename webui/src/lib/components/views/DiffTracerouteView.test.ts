import { fromBinary, fromJson, toBinary, type JsonObject } from '@bufbuild/protobuf';
import { fireEvent, render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import * as Pb from '@as203038/lg-protobuf/lookingglass/v0/lookingglass_pb';
import DiffTracerouteView from './DiffTracerouteView.svelte';

// The client uses the binary format, so each rtt_ms arrives as a float32.
const traceroute = (hops: JsonObject[]) =>
	fromBinary(
		Pb.TracerouteParsedSchema,
		toBinary(Pb.TracerouteParsedSchema, fromJson(Pb.TracerouteParsedSchema, { hops }))
	);

const a = (rttMs: number): JsonObject => ({ ip: '192.0.2.1', hostname: 'rtr-a.example', rttMs });
const b = (rttMs: number): JsonObject => ({ ip: '192.0.2.5', hostname: '192.0.2.5', rttMs });
const lost: JsonObject = { ip: '', hostname: '', rttMs: 0 };
const mtu = (probe: JsonObject, mtu: number): JsonObject => ({ ...probe, mtu });

// Each argument is one hop: its TTL is its position.
const trace = (...hops: JsonObject[][]) =>
	traceroute(hops.map((probes, i) => ({ ttl: i + 1, probes })));

// Returns the RTT cell of each body row, one span after the other.
function renderRtts(oldHops: JsonObject[], newHops: JsonObject[]): string[] {
	const { container } = render(DiffTracerouteView, {
		oldTp: traceroute(oldHops),
		newTp: traceroute(newHops)
	});
	return Array.from(container.querySelectorAll('tbody tr td:last-child'), (td) =>
		Array.from(td.querySelectorAll('span'), (s) => s.textContent).join(' ')
	);
}

// Returns each body row as [ttl, diff, old hosts, new hosts, RTTs], with the lines of a cell joined by " / ".
function renderRows(oldTp: Pb.TracerouteParsed, newTp: Pb.TracerouteParsed): string[][] {
	const { container } = render(DiffTracerouteView, { oldTp, newTp });
	return Array.from(container.querySelectorAll('tbody tr'), (tr) =>
		Array.from(tr.querySelectorAll('td'), (td) => {
			const lines = Array.from(td.querySelectorAll('div > span'), (s) =>
				s.textContent!.replace(/\s+/g, ' ').trim()
			);
			return lines.length ? lines.join(' / ') : td.textContent!.trim();
		})
	);
}

describe('DiffTracerouteView', () => {
	it('shows each RTT as the router printed it', () => {
		const hop1: JsonObject = {
			ttl: 1,
			probes: [{ ip: '192.0.2.1', rttMs: 0.682 }, { rttMs: 0.514 }]
		};
		const rtts = renderRtts(
			[hop1, { ttl: 2, probes: [{ ip: '198.51.100.1', rttMs: 2505.862 }] }],
			[hop1, { ttl: 2, probes: [{ ip: '198.51.100.2', rttMs: 2505.863 }, { rttMs: 0 }] }]
		);
		expect(rtts).toEqual(['0.682 ms 0.514 ms', '2505.862 ms 2505.863 ms *']);
	});

	it('shows a reply with an RTT of 0 as an RTT, not as a lost probe', () => {
		const hop1: JsonObject = { ttl: 1, probes: [{ ip: '10.0.0.254', rttMs: 0 }, { rttMs: 0 }] };
		const rtts = renderRtts(
			[hop1, { ttl: 2, probes: [{ ip: '198.51.100.1', rttMs: 0 }] }],
			[hop1, { ttl: 2, probes: [{ ip: '198.51.100.2', rttMs: 0 }] }]
		);
		expect(rtts).toEqual(['0 ms *', '0 ms 0 ms']);
	});

	it('marks a hop changed when MPLS labels differ and renders MPLS badges', () => {
		const { container } = render(DiffTracerouteView, {
			oldTp: traceroute([
				{
					ttl: 1,
					probes: [
						{
							ip: '198.51.100.1',
							rttMs: 5.1,
							mplsLabels: [{ label: 1000, exp: 0, bottomOfStack: true, ttl: 1 }]
						}
					]
				}
			]),
			newTp: traceroute([
				{
					ttl: 1,
					probes: [
						{
							ip: '198.51.100.1',
							rttMs: 5.1,
							mplsLabels: [{ label: 2000, exp: 0, bottomOfStack: true, ttl: 1 }]
						}
					]
				}
			])
		});
		const row = container.querySelector('tbody tr')!;
		expect(row.textContent).toContain('~');
		expect(row.textContent).toContain('MPLS 1000');
		expect(row.textContent).toContain('MPLS 2000');
	});

	it('filters out unchanged hops when Changes only is toggled', async () => {
		const hop1: JsonObject = { ttl: 1, probes: [{ ip: '192.0.2.1', rttMs: 1.0 }] };
		const { container, getByRole } = render(DiffTracerouteView, {
			oldTp: traceroute([hop1, { ttl: 2, probes: [{ ip: '198.51.100.1', rttMs: 2.0 }] }]),
			newTp: traceroute([hop1, { ttl: 2, probes: [{ ip: '198.51.100.2', rttMs: 3.0 }] }])
		});

		expect(container.textContent).toContain('192.0.2.1');
		await fireEvent.click(getByRole('button', { name: 'Changes only' }));
		expect(container.textContent).not.toContain('192.0.2.1');
		expect(container.textContent).toContain('198.51.100.2');
	});

	it('does not mark a hop when only the RTT is different', () => {
		const rows = renderRows(trace([a(1.5), a(2.5), a(3.5)]), trace([a(1.25), a(2.25), a(3.25)]));
		expect(rows).toEqual([['1', '', 'rtr-a.example', 'rtr-a.example', '1.25 ms 2.25 ms 3.25 ms']]);
	});

	it('lists each responder once and does not mark another probe order', () => {
		const rows = renderRows(trace([a(1.5), b(2.5), b(3.5)]), trace([b(1.5), a(2.5), a(3.5)]));
		expect(rows).toEqual([
			['1', '', 'rtr-a.example / 192.0.2.5', '192.0.2.5 / rtr-a.example', '1.5 ms / 2.5 ms 3.5 ms']
		]);
	});

	it('marks a hop when another router answers, with the old and new RTTs', () => {
		const rows = renderRows(trace([a(1.5), a(2.5)]), trace([a(1.25), b(2.25)]));
		expect(rows).toEqual([
			['1', '~', 'rtr-a.example', 'rtr-a.example / 192.0.2.5', '1.5 ms 2.5 ms / 1.25 ms / 2.25 ms']
		]);
	});

	it('does not mark a hop when a probe of the same router is lost', () => {
		const rows = renderRows(trace([a(1.5), a(2.5), a(3.5)]), trace([a(1.5), lost, a(3.5)]));
		expect(rows).toEqual([['1', '', 'rtr-a.example', 'rtr-a.example / *', '1.5 ms 3.5 ms / *']]);
	});

	it('shows * once for a hop that no probe answered', () => {
		const rows = renderRows(trace([lost, lost, lost]), trace([lost, lost, lost]));
		expect(rows).toEqual([['1', '', '*', '*', '* * *']]);
	});

	it('marks a hop that starts to answer', () => {
		const rows = renderRows(trace([lost, lost]), trace([lost, a(2.5)]));
		expect(rows).toEqual([['1', '~', '*', 'rtr-a.example / *', '* * / 2.5 ms / *']]);
	});

	it('collapses a tail of unchanged hops that no probe answered', async () => {
		const tp = trace([a(1.5)], [lost], [lost], [lost]);
		const { container, getByRole } = render(DiffTracerouteView, { oldTp: tp, newTp: tp });
		expect(container.textContent).toContain('3 unchanged timed-out hops');
		expect(container.querySelectorAll('tbody tr')).toHaveLength(2);
		await fireEvent.click(getByRole('button', { name: 'Show all' }));
		expect(container.querySelectorAll('tbody tr')).toHaveLength(5);
	});

	it('shows * as the host of an answer that has no responder', () => {
		const rows = renderRows(trace([{ rttMs: 1.5 }]), trace([{ rttMs: 1.5 }]));
		expect(rows).toEqual([['1', '', '*', '*', '1.5 ms']]);
	});

	// traceroute --mtu prints a new MTU once, at the first probe of the hop.
	it.each([
		['another router answers first', [mtu(a(1), 1400), b(2)], [mtu(b(1), 1400), a(2)], ''],
		[
			'the MTUs come in another order',
			[mtu(a(1), 1500), mtu(b(2), 1400)],
			[mtu(b(1), 1400), mtu(a(2), 1500)],
			''
		],
		['the first probe is lost', [mtu(a(1), 1400), a(2)], [mtu(lost, 1400), a(2)], ''],
		[
			'a later MTU is different',
			[mtu(a(1), 1500), mtu(a(2), 1400)],
			[mtu(a(1), 1500), mtu(a(2), 1300)],
			'~'
		],
		['the MTU of a lost probe is different', [mtu(lost, 1500)], [mtu(lost, 1400)], '~']
	])('compares the MTUs of a hop when %s', (_, oldHop, newHop, diff) => {
		expect(renderRows(trace(oldHop), trace(newHop))[0][1]).toBe(diff);
	});

	it('puts the RTTs of each responder on the line of that responder', () => {
		const rows = renderRows(trace([a(1), a(2), b(3)]), trace([a(1), a(2), b(3)]));
		expect(rows).toEqual([
			['1', '', 'rtr-a.example / 192.0.2.5', 'rtr-a.example / 192.0.2.5', '1 ms 2 ms / 3 ms']
		]);
	});
});
