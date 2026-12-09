<script lang="ts">
	import { float32 } from '$lib/format';
	import type { Pb } from '$lib/grpc';
	import {
		annotationTooltip,
		formatMplsDetail,
		formatMplsShort,
		formatMplsWire,
		groupHopBranches
	} from '$lib/traceroute';

	interface Props {
		oldTp: Pb.TracerouteParsed;
		newTp: Pb.TracerouteParsed;
	}
	let { oldTp, newTp }: Props = $props();

	interface HopLine {
		label: string;
		asn: number;
		mpls: Pb.MPLSLabel[];
		rtts: string;
		title: string;
	}

	interface HopSide {
		key: string;
		lines: HopLine[];
	}

	interface DiffHop {
		ttl: number;
		old?: HopSide;
		new?: HopSide;
		status: 'added' | 'removed' | 'changed' | 'unchanged';
	}

	/** One line per responder with its RTTs, then one '*' line for the lost probes. */
	function hopSide(hop: Pb.TracerouteHop): HopSide {
		const g = groupHopBranches(hop.probes);
		const lines: HopLine[] = g.branches.map((b) => ({
			label: b.hostname && b.hostname !== b.ip ? b.hostname : b.ip || b.hostname,
			asn: b.asn,
			mpls: b.mplsLabels,
			rtts: b.rtts.map((r) => [float32(r.rttMs) + ' ms', ...r.annotations].join(' ')).join(' '),
			title: b.rtts.flatMap((r) => r.annotations.map(annotationTooltip)).join(', ')
		}));
		if (g.lostCount > 0 || lines.length === 0) {
			const stars = Array.from({ length: Math.max(g.lostCount, 1) }, () => '*').join(' ');
			lines.push({ label: '*', asn: 0, mpls: [], rtts: stars, title: '' });
		}
		// RTT and probe order change on each run, so the key leaves them out.
		const key = g.branches
			.map((b) => {
				const anns = [...new Set(b.rtts.flatMap((r) => r.annotations))].sort().join(',');
				return [b.ip, b.hostname, b.asn, formatMplsWire(b.mplsLabels), b.mtu, anns].join('-');
			})
			.sort()
			.concat(`mtu-${g.hopMtu}`)
			.join('|');
		return { key, lines };
	}

	const maxTtl = $derived(
		Math.max(
			oldTp.hops.length ? oldTp.hops[oldTp.hops.length - 1].ttl : 0,
			newTp.hops.length ? newTp.hops[newTp.hops.length - 1].ttl : 0
		)
	);

	const rows = $derived.by(() => {
		const oldMap = new Map(oldTp.hops.map((h) => [h.ttl, h]));
		const newMap = new Map(newTp.hops.map((h) => [h.ttl, h]));
		const arr: DiffHop[] = [];

		for (let ttl = 1; ttl <= maxTtl; ttl++) {
			const o = oldMap.get(ttl);
			const n = newMap.get(ttl);
			if (!o && !n) continue;

			if (o && !n) arr.push({ ttl, old: hopSide(o), status: 'removed' });
			else if (!o && n) arr.push({ ttl, new: hopSide(n), status: 'added' });
			else if (o && n) {
				const old = hopSide(o);
				const cur = hopSide(n);
				arr.push({
					ttl,
					old,
					new: cur,
					status: old.key === cur.key ? 'unchanged' : 'changed'
				});
			}
		}
		return arr;
	});

	let changesOnly = $state(false);

	const diffCounts = $derived.by(() => {
		let added = 0;
		let removed = 0;
		let changed = 0;
		for (const r of rows) {
			if (r.status === 'added') added++;
			else if (r.status === 'removed') removed++;
			else if (r.status === 'changed') changed++;
		}
		return { added, removed, changed };
	});

	const visibleRows = $derived(changesOnly ? rows.filter((r) => r.status !== 'unchanged') : rows);
</script>

{#snippet hosts(lines: HopLine[])}
	<div class="flex flex-col">
		{#each lines as l, i (i)}
			<span class="flex items-center gap-1">
				<span>{l.label}</span>
				{#if l.asn > 0}
					<span class="opacity-75">AS{l.asn}</span>
				{/if}
				{#if l.mpls.length > 0}
					<span
						class="rounded px-1 text-[10px]"
						style="background-color: color-mix(in oklab, var(--color-info) 16%, transparent); color: var(--color-info);"
						title={formatMplsDetail(l.mpls)}
					>
						MPLS {formatMplsShort(l.mpls)}
					</span>
				{/if}
			</span>
		{/each}
	</div>
{/snippet}

{#snippet rtts(lines: HopLine[])}
	{#each lines as l, i (i)}
		<span title={l.title || undefined}>{l.rtts}</span>
	{/each}
{/snippet}

<div
	class="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-1.5 font-mono text-xs"
	style="border-color: var(--color-border); color: var(--color-fg-muted);"
>
	<div class="flex flex-wrap items-center gap-2">
		<span>{visibleRows.length} hop{visibleRows.length === 1 ? '' : 's'}</span>
		{#if diffCounts.added > 0}
			<span class="lg-badge lg-badge-success !px-1.5 !py-0 text-[10px]">+{diffCounts.added}</span>
		{/if}
		{#if diffCounts.removed > 0}
			<span class="lg-badge lg-badge-danger !px-1.5 !py-0 text-[10px]">-{diffCounts.removed}</span>
		{/if}
		{#if diffCounts.changed > 0}
			<span class="lg-badge lg-badge-warning !px-1.5 !py-0 text-[10px]">~{diffCounts.changed}</span>
		{/if}
	</div>
	<button
		type="button"
		class="rounded-md border px-2 py-0.5 text-[11px] transition-colors"
		class:font-semibold={changesOnly}
		style="border-color: {changesOnly
			? 'var(--color-accent)'
			: 'var(--color-border)'}; background-color: {changesOnly
			? 'color-mix(in oklab, var(--color-accent) 16%, transparent)'
			: 'transparent'}; color: {changesOnly ? 'var(--color-accent)' : 'var(--color-fg-muted)'};"
		aria-pressed={changesOnly}
		onclick={() => (changesOnly = !changesOnly)}
	>
		Changes only
	</button>
</div>

<div class="flex-1 overflow-auto bg-(--color-bg)">
	<table class="w-full font-mono text-xs tabular-nums">
		<thead
			class="sticky top-0"
			style="background-color: var(--color-bg-inset); color: var(--color-fg-subtle);"
		>
			<tr class="text-left">
				<th class="w-8 px-3 py-2 font-normal">#</th>
				<th class="px-3 py-2 font-normal">Diff</th>
				<th class="px-3 py-2 font-normal">Host (Old)</th>
				<th class="px-3 py-2 font-normal">Host (New)</th>
				<th class="px-3 py-2 text-right font-normal">RTT</th>
			</tr>
		</thead>
		<tbody>
			{#if visibleRows.length === 0}
				<tr class="border-t" style="border-color: var(--color-border);">
					<td colspan="5" class="px-4 py-6 text-center" style="color: var(--color-fg-muted);">
						No differences found.
					</td>
				</tr>
			{/if}
			{#each visibleRows as r (r.ttl)}
				<tr
					class="border-t *:align-top"
					style="border-color: var(--color-border); background-color: {r.status === 'added'
						? 'color-mix(in oklab, var(--color-success) 10%, transparent)'
						: r.status === 'removed'
							? 'color-mix(in oklab, var(--color-danger) 10%, transparent)'
							: r.status === 'changed'
								? 'color-mix(in oklab, var(--color-warning) 10%, transparent)'
								: 'transparent'};"
				>
					<td
						class="px-3 py-1.5 text-right whitespace-nowrap"
						style="color: var(--color-fg-muted);"
					>
						{r.ttl}
					</td>
					<td class="px-3 py-1.5 font-bold whitespace-nowrap">
						{#if r.status === 'added'}<span style="color: var(--color-success)">+</span>
						{:else if r.status === 'removed'}<span style="color: var(--color-danger)">-</span>
						{:else if r.status === 'changed'}<span style="color: var(--color-warning)">~</span>
						{/if}
					</td>
					<td class="px-3 py-1.5 whitespace-nowrap opacity-70">
						{#if r.old}{@render hosts(r.old.lines)}{/if}
					</td>
					<td class="px-3 py-1.5 whitespace-nowrap">
						{#if r.new}{@render hosts(r.new.lines)}{/if}
					</td>
					<td class="px-3 py-1.5 text-right whitespace-nowrap">
						{#if r.old && r.new && r.status === 'changed'}
							<!-- Side by side: each line is level with its responder in the old or new host column. -->
							<div class="flex items-start justify-end gap-4">
								<div class="flex flex-col items-end line-through opacity-50">
									{@render rtts(r.old.lines)}
								</div>
								<div class="flex flex-col items-end text-(--color-success)">
									{@render rtts(r.new.lines)}
								</div>
							</div>
						{:else}
							<div class="flex flex-col items-end">
								{@render rtts((r.new ?? r.old)?.lines ?? [])}
							</div>
						{/if}
					</td>
				</tr>
			{/each}
		</tbody>
	</table>
</div>
