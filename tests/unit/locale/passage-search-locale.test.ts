import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCallContext, runWithLocale } from '../../../src/locale/context.js';
import { PassageSearch } from '../../../src/services/editorial/passage-search.js';
import { HolographicMemorySystem } from '../../../src/services/memory/hhm/holographic-memory-system.js';
import { PersistentStore } from '../../../src/services/editorial/persistent-store.js';

it('keeps Portuguese and English passage indexes separate across concurrent calls', async () => {
	const projectPath = await mkdtemp(join(tmpdir(), 'passage-locale-'));
	const store = new PersistentStore(join(projectPath, 'editorial.sqlite'));
	const doc = {
		projectId: 'project',
		documentId: 'chapter',
		title: 'Chapter',
		text: 'Ela tremia de medo no corredor escuro.',
		revision: 'revision',
		path: 'Draft/Chapter',
		order: 0,
		metadata: {},
	};
	const source = {
		projectPath,
		projectId: doc.projectId,
		list: async () => [doc],
		read: async () => doc,
	};
	let search = new PassageSearch(source, store);
	const calls = jest.spyOn(HolographicMemorySystem.prototype, 'searchDocuments');
	const query = (requested: 'en' | 'pt-BR', text: string) =>
		runWithLocale(createCallContext({ toolName: 'search_passages', requested }), () =>
			search.search(text, { mode: 'semantic' })
		);
	try {
		await query('en', 'fear');
		const [pt, en] = await Promise.all([query('pt-BR', 'medo'), query('en', 'fear')]);
		expect(pt.results[0]?.matchedConcepts).toContain('fear');
		expect(pt.index.changedDocuments).toBe(1);
		expect(en.results).toEqual([]);
		expect(en.index.changedDocuments).toBe(0);
		expect((await query('pt-BR', 'medo')).index.changedDocuments).toBe(0);
		await search.close();
		search = new PassageSearch(source, store);
		const restarted = await Promise.all([query('pt-BR', 'medo'), query('en', 'fear')]);
		expect(restarted.map((result) => result.index.changedDocuments)).toEqual([0, 0]);
		expect(restarted[0].results[0]?.matchedConcepts).toContain('fear');
		expect(restarted[1].results).toEqual([]);
		expect(
			calls.mock.contexts.map(
				(engine) => (engine as HolographicMemorySystem)['embeddingSpace']?.revision
			)
		).toEqual(expect.arrayContaining(['1', '1-pt-BR']));
	} finally {
		calls.mockRestore();
		try {
			await search.close();
		} finally {
			store.close();
			await rm(projectPath, { recursive: true, force: true });
		}
	}
});
