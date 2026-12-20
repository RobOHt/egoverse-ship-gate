import { use, useMemo } from "react";
import { Link, useQueryParams } from "../app/router";
import { Chip, ExternalLink, PageHeader, Section } from "../components/ui";
import { loadChecks, loadEpisodes } from "../data/load";
import { GENERATIONS } from "../data/validate";
import { capital, hours, int, num, ofN, pct, seconds } from "../lib/format";

const PAGE_SIZE = 50;

type SortKey = "flags" | "frames" | "oov_frac_max" | "head_max_step_m" | "max_wrist_step_m" | "bone_break_frac" | "jitter_mm";

export default function EpisodesPage() {
  const episodesP = loadEpisodes();
  const checksP = loadChecks();

  const episodes = use(episodesP);
  const checks = use(checksP);

  const [query, setQuery] = useQueryParams();
  const gen = query.get("gen") ?? "all";
  const active = query.get("active") ?? "all";
  const batchOnly = query.get("batch") === "1";
  const detailOnly = query.get("detail") === "1";
  const flag = query.get("flag") ?? "all";
  const search = query.get("q") ?? "";
  const sort = (query.get("sort") as SortKey | null) ?? "flags";
  const dir = query.get("dir") === "asc" ? "asc" : "desc";
  const pageRaw = Number.parseInt(query.get("page") ?? "1", 10);

  const checkName = useMemo(() => new Map(checks.map((c) => [c.id, c.name])), [checks]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return episodes.filter((e) => {
      if (gen !== "all" && e.generation !== gen) return false;
      if (active === "yes" && e.active !== true) return false;
      if (active === "no" && e.active !== false) return false;
      if (batchOnly && !e.inRandomActiveBatch) return false;
      if (detailOnly && !e.hasDetail) return false;
      if (flag === "any" && e.flags.length === 0) return false;
      if (flag === "clean" && e.flags.length > 0) return false;
      if (flag !== "all" && flag !== "any" && flag !== "clean") {
        if (!e.flags.includes(flag) && !e.monitors.includes(flag)) return false;
      }
      if (q) {
        const hay = `${e.id} ${e.task ?? ""} ${e.prefix} ${e.sampleGroup}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [episodes, gen, active, batchOnly, detailOnly, flag, search]);

  const sorted = useMemo(() => {
    const mul = dir === "asc" ? 1 : -1;
    const val = (e: (typeof episodes)[number]): number => {
      if (sort === "flags") return e.flags.length * 1000 + (e.hasDetail ? 1 : 0);
      if (sort === "frames") return e.frames;
      return e.metrics[sort] ?? -1;
    };
    return [...filtered].sort((a, b) => {
      const diff = val(a) - val(b);
      if (diff !== 0) return diff * mul;
      return a.id.localeCompare(b.id);
    });
  }, [filtered, sort, dir]);

  const totalPages = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  const page = Number.isFinite(pageRaw) ? Math.min(totalPages, Math.max(1, pageRaw)) : 1;
  const rows = sorted.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const viewHours = filtered.reduce((acc, e) => acc + e.seconds / 3600, 0);
  const hasFilters = gen !== "all" || active !== "all" || batchOnly || detailOnly || flag !== "all" || search.trim() !== "";

  const toggleSort = (key: SortKey) => {
    if (sort === key) setQuery({ dir: dir === "desc" ? "asc" : "desc", page: null });
    else setQuery({ sort: key, dir: "desc", page: null });
  };

  const sortIndicator = (key: SortKey) => (sort === key ? (dir === "desc" ? " v" : " ^") : "");

  return (
    <>
      <PageHeader
        eyebrow="Analyzed sample"
        title="Episodes"
        lead={`All ${int(episodes.length)} sampled Mecka EgoVerse episodes with flags, monitors, key metrics, inspector links, and EgoVerse Explorer links for active rows.`}
      />

      <Section
        id="episode-browser"
        title={`Showing ${ofN(filtered.length, episodes.length)} episodes (${hours(viewHours)})`}
        aside={
          hasFilters ? (
            <button
              type="button"
              className="btn btn--small"
              onClick={() =>
                setQuery({
                  gen: null,
                  active: null,
                  batch: null,
                  detail: null,
                  flag: null,
                  q: null,
                  page: null,
                })
              }
            >
              Reset filters
            </button>
          ) : null
        }
      >
        <div className="toolbar" role="region" aria-label="Filter episodes">
          <div className="field field--grow">
            <label htmlFor="ep-search">Search hash, task, or group</label>
            <input
              id="ep-search"
              type="search"
              className="input"
              placeholder="e.g. 692ee089 or flagship"
              value={search}
              onChange={(e) => setQuery({ q: e.target.value || null, page: null })}
            />
          </div>

          <div className="field">
            <label htmlFor="ep-gen">Generation</label>
            <select
              id="ep-gen"
              className="select"
              value={gen}
              onChange={(e) => setQuery({ gen: e.target.value === "all" ? null : e.target.value, page: null })}
            >
              <option value="all">All generations</option>
              {GENERATIONS.map((g) => (
                <option key={g} value={g}>
                  {capital(g)}
                </option>
              ))}
            </select>
          </div>

          <div className="field">
            <label htmlFor="ep-active">Database status</label>
            <select
              id="ep-active"
              className="select"
              value={active}
              onChange={(e) => setQuery({ active: e.target.value === "all" ? null : e.target.value, page: null })}
            >
              <option value="all">All statuses</option>
              <option value="yes">Active in database</option>
              <option value="no">Not active</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="ep-flag">Check flag or monitor</label>
            <select
              id="ep-flag"
              className="select"
              value={flag}
              onChange={(e) => setQuery({ flag: e.target.value === "all" ? null : e.target.value, page: null })}
            >
              <option value="all">All episodes</option>
              <option value="any">Any gate or verifier flag</option>
              <option value="clean">No gate or verifier flag</option>
              {checks.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={batchOnly}
              onChange={(e) => setQuery({ batch: e.target.checked ? "1" : null, page: null })}
            />
            Random active batch
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={detailOnly}
              onChange={(e) => setQuery({ detail: e.target.checked ? "1" : null, page: null })}
            />
            Has inspector
          </label>
        </div>

        {rows.length === 0 ? (
          <p className="empty-note">No episodes match the current filters.</p>
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Episode</th>
                    <th>Generation</th>
                    <th>Status</th>
                    <th className="num">
                      <button type="button" className="sort-btn" onClick={() => toggleSort("frames")}>
                        Length{sortIndicator("frames")}
                      </button>
                    </th>
                    <th>
                      <button type="button" className="sort-btn" onClick={() => toggleSort("flags")}>
                        Flags{sortIndicator("flags")}
                      </button>
                    </th>
                    <th className="num">
                      <button type="button" className="sort-btn" onClick={() => toggleSort("oov_frac_max")}>
                        Out of view{sortIndicator("oov_frac_max")}
                      </button>
                    </th>
                    <th className="num">
                      <button type="button" className="sort-btn" onClick={() => toggleSort("head_max_step_m")}>
                        Max head step{sortIndicator("head_max_step_m")}
                      </button>
                    </th>
                    <th className="num">
                      <button type="button" className="sort-btn" onClick={() => toggleSort("max_wrist_step_m")}>
                        Max wrist step{sortIndicator("max_wrist_step_m")}
                      </button>
                    </th>
                    <th className="num">
                      <button type="button" className="sort-btn" onClick={() => toggleSort("bone_break_frac")}>
                        Bone break{sortIndicator("bone_break_frac")}
                      </button>
                    </th>
                    <th>Links</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((e) => (
                    <tr key={e.id}>
                      <td>
                        <div className="mono" style={{ fontSize: "0.8rem" }}>
                          {e.hasDetail ? <Link to={`/episodes/${e.id}`}>{e.id}</Link> : e.id}
                        </div>
                        <div className="muted" style={{ fontSize: "0.75rem" }}>
                          {e.prefix} · {e.sampleGroup}
                          {e.task ? ` · ${e.task}` : ""}
                        </div>
                      </td>
                      <td>{capital(e.generation)}</td>
                      <td>
                        <div className="chip-list">
                          {e.active === true ? <span className="badge badge--good">Active</span> : <span className="badge badge--plain">Inactive</span>}
                          {e.inRandomActiveBatch ? <span className="badge badge--outline">Batch</span> : null}
                        </div>
                      </td>
                      <td className="num">
                        <div>{seconds(e.seconds)}</div>
                        <div className="muted" style={{ fontSize: "0.74rem" }}>
                          {int(e.frames)} frames
                        </div>
                      </td>
                      <td>
                        {e.flags.length === 0 ? (
                          <span className="muted">None</span>
                        ) : (
                          <div className="chip-list">
                            {e.flags.map((f) => (
                              <Chip key={f} to={`/checks/${f}`} title={checkName.get(f) ?? f}>
                                {f}
                              </Chip>
                            ))}
                          </div>
                        )}
                      </td>
                      <td className="num">
                        {e.metrics.oov_frac_max !== null && e.metrics.oov_frac_max !== undefined ? pct(e.metrics.oov_frac_max) : "n/a"}
                      </td>
                      <td className="num">
                        {e.metrics.head_max_step_m !== null && e.metrics.head_max_step_m !== undefined
                          ? `${num(e.metrics.head_max_step_m, 3)} m`
                          : "n/a"}
                      </td>
                      <td className="num">
                        {e.metrics.max_wrist_step_m !== null && e.metrics.max_wrist_step_m !== undefined
                          ? `${num(e.metrics.max_wrist_step_m, 3)} m`
                          : "n/a"}
                      </td>
                      <td className="num">
                        {e.metrics.bone_break_frac !== null && e.metrics.bone_break_frac !== undefined ? pct(e.metrics.bone_break_frac) : "n/a"}
                      </td>
                      <td>
                        <div className="chip-list">
                          {e.hasDetail ? (
                            <Link to={`/episodes/${e.id}`} className="btn btn--small">
                              Inspect
                            </Link>
                          ) : null}
                          {e.explorerUrl ? (
                            <ExternalLink href={e.explorerUrl} className="btn btn--small">
                              Explorer
                            </ExternalLink>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 ? (
              <div className="pager">
                <span>
                  Page {int(page)} of {int(totalPages)} ({int(filtered.length)} matching episodes)
                </span>
                <div className="pager__controls">
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={page <= 1}
                    onClick={() => setQuery({ page: page - 1 <= 1 ? null : String(page - 1) })}
                  >
                    Previous
                  </button>
                  <button
                    type="button"
                    className="btn btn--small"
                    disabled={page >= totalPages}
                    onClick={() => setQuery({ page: String(page + 1) })}
                  >
                    Next
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </Section>
    </>
  );
}
