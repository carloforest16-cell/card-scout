/**
 * Lit TOUTES les lignes d'une requête Supabase. L'API plafonne chaque réponse à
 * 1000 lignes, même avec `.range(0, 1999)`, et sans le signaler.
 * La requête doit avoir un `.order()` sur une clé unique, sinon les pages se
 * recouvrent.
 * @template T
 * @param {(from: number, to: number) => PromiseLike<{ data: T[] | null; error: any }>} run
 * @param {number} [pageSize]
 * @returns {Promise<T[]>}
 */
export async function readAllRows(run, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await run(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < pageSize) return out;
  }
}
