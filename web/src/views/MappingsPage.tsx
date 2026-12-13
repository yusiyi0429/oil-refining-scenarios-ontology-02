import { useEffect, useState } from 'react';
import { parseMappings, UNVERIFIED, type Mapping, type Mappings } from '../contract';
import { fetchText } from '../data';
import { Spinner } from '../ui';

// SKOS mapping predicates as a reader says them; the CURIE stays under the tag
const RELATION: Record<string, string> = {
  'skos:exactMatch': '等价',
  'skos:closeMatch': '近似等价',
  'skos:broadMatch': '上位概念',
  'skos:narrowMatch': '下位概念',
  'skos:relatedMatch': '相关',
};

function expand(curies: Record<string, string>, curie: string): string | undefined {
  const at = curie.indexOf(':');
  const base = at > 0 ? curies[curie.slice(0, at)] : undefined;
  return base === undefined ? undefined : base + curie.slice(at + 1);
}

function Target({ row, curies }: { row: Mapping; curies: Record<string, string> }) {
  if (row.object_id.startsWith(UNVERIFIED)) {
    return (
      <>
        <span className="obj">
          <b className="muted">{row.object_label}</b>
          <span className="tag pending">待核验</span>
        </span>
      </>
    );
  }
  const iri = expand(curies, row.object_id);
  return (
    <>
      <b>{row.object_label}</b>
      {iri?.startsWith('http') ? (
        <a className="id-link" href={iri} target="_blank" rel="noreferrer" title={iri}>
          {row.object_id}
        </a>
      ) : (
        <code title={iri}>{row.object_id}</code>
      )}
    </>
  );
}

type Load = { status: 'loading' } | { status: 'ready'; data: Mappings } | { status: 'error'; message: string };

export function MappingsPage() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  useEffect(() => {
    let live = true;
    fetchText('mappings.json')
      .then((text) => parseMappings(JSON.parse(text)))
      .then(
        (data) => live && setLoad({ status: 'ready', data }),
        (e: unknown) => live && setLoad({ status: 'error', message: e instanceof Error ? e.message : String(e) }),
      );
    return () => {
      live = false;
    };
  }, []);

  if (load.status === 'loading') return <Spinner />;
  if (load.status === 'error') return <pre className="err">{load.message}</pre>;
  const { curie_map: curies, mappings: rows } = load.data;
  const verified = rows.filter((r) => !r.object_id.startsWith(UNVERIFIED)).length;
  return (
    <main className="page">
      <section className="panel" aria-labelledby="maps-title">
        <header className="panel-head">
          <h2 id="maps-title">上层本体映射</h2>
          <span className="muted num">
            已核验 {verified} / {rows.length}
          </span>
        </header>
        <div className="table-scroll">
          <table className="maps">
            <thead>
              <tr>
                <th scope="col">本地类</th>
                <th scope="col">关系</th>
                <th scope="col">上层本体类</th>
                <th scope="col">核验依据</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={`${r.subject_id} ${r.object_id}`}>
                  <td>
                    <b>{r.subject_label}</b>
                    <code>{r.subject_id}</code>
                  </td>
                  <td>
                    <span className="tag">{RELATION[r.predicate_id] ?? r.predicate_id}</span>
                    <code>{r.predicate_id}</code>
                  </td>
                  <td>
                    <Target row={r} curies={curies} />
                  </td>
                  <td className="basis">
                    <span>
                      {r.object_source ? (
                        <a className="link" href={r.object_source} target="_blank" rel="noreferrer">
                          {r.object_source_version ?? '来源'}
                        </a>
                      ) : null}
                      {r.mapping_date ? <span className="num muted">{r.mapping_date}</span> : null}
                    </span>
                    {r.comment ? <span className="muted">{r.comment}</span> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
