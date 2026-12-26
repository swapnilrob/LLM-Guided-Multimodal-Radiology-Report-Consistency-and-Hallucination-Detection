import { useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import Layout from '../components/layout/Layout';
import SectionHeader from '../components/common/SectionHeader';
import { GLOSSARY } from '../data/glossary';

const ENTRIES = Object.entries(GLOSSARY)
  .map(([key, entry]) => ({ key, ...entry }))
  .sort((a, b) => a.term.localeCompare(b.term));

/** F30 — searchable list of all terms. */
export default function GlossaryPage() {
  const [query, setQuery] = useState('');

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const found = ENTRIES.filter((e) => !q || `${e.term} ${e.text}`.toLowerCase().includes(q));
    return ['Radiology', 'AI and metrics']
      .map((name) => ({ name, entries: found.filter((e) => e.group === name) }))
      .filter((g) => g.entries.length > 0);
  }, [query]);

  return (
    <Layout>
      <div className="max-w-4xl mx-auto space-y-4">
        <div>
          <h1 className="text-xl font-bold text-text-dark">Glossary</h1>
          <p className="text-sm text-text-medium mt-0.5">Radiology and AI terms used in this app</p>
        </div>
        <div className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-text-light" />
          <input
            type="search"
            aria-label="Search the glossary"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search a term..."
            className="w-full bg-panel border border-border-light rounded pl-10 pr-4 py-2.5 text-sm text-text-dark placeholder:text-text-light focus:border-border-focus focus:outline-none"
          />
        </div>
        {groups.length === 0 && <p className="text-sm text-text-medium text-center py-8">No term matches "{query}".</p>}
        {groups.map((group) => (
          <section key={group.name} className="bg-panel rounded border border-border-light overflow-hidden">
            <SectionHeader title={group.name} />
            <dl className="divide-y divide-border-light">
              {group.entries.map((e) => (
                <div key={e.key} className="px-4 py-3 sm:grid sm:grid-cols-3 sm:gap-4">
                  <dt className="text-sm font-semibold text-text-dark">{e.term}</dt>
                  <dd className="text-sm text-text-medium sm:col-span-2 mt-1 sm:mt-0">{e.text}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </Layout>
  );
}
