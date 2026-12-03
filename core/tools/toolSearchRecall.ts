import { oneLine, searchIndex, tokenizeQuery } from "./toolSearch";
import type { ToolIndexEntry } from "./toolSearch";
import type { MeasuredTool } from "./toolOverhead";

/**
 * Offline recall of the tool search (Track Z, Z12): task phrases a person or
 * a model might use, each with the one fixture tool that should come back.
 * No model is called; the same phrases against the same fixture lists give
 * the same numbers on every machine. The result decides whether a live
 * measurement (Z4) is worth running: if the search cannot find the tool in
 * the first five results offline, a model will not do better with it.
 */

export interface RecallCase {
  phrase: string;
  expect: string;
}

export const RECALL_CASES: RecallCase[] = [
  { phrase: "open a file and read what is in it", expect: "read_file" },
  { phrase: "look at several files at once", expect: "read_multiple_files" },
  { phrase: "save new text to a file", expect: "write_file" },
  { phrase: "change a few lines in a file", expect: "edit_file" },
  { phrase: "make a new folder", expect: "create_directory" },
  { phrase: "what is in this folder", expect: "list_directory" },
  {
    phrase: "show folder contents with file sizes",
    expect: "list_directory_with_sizes",
  },
  {
    phrase: "show the whole directory structure as a tree",
    expect: "directory_tree",
  },
  { phrase: "rename a file", expect: "move_file" },
  { phrase: "find files whose name matches a pattern", expect: "search_files" },
  {
    phrase: "when was this file last modified and how big is it",
    expect: "get_file_info",
  },
  {
    phrase: "which directories am I allowed to touch",
    expect: "list_allowed_directories",
  },
  { phrase: "commit a file to a github repo", expect: "create_or_update_file" },
  { phrase: "find repositories about a topic", expect: "search_repositories" },
  { phrase: "start a new repository", expect: "create_repository" },
  {
    phrase: "read a file from a repository on github",
    expect: "get_file_contents",
  },
  { phrase: "push several files in one commit", expect: "push_files" },
  { phrase: "file a bug report", expect: "create_issue" },
  { phrase: "open a pull request", expect: "create_pull_request" },
  { phrase: "copy a repository to my account", expect: "fork_repository" },
  { phrase: "start a new branch", expect: "create_branch" },
  { phrase: "show the commit history of a branch", expect: "list_commits" },
  { phrase: "show open issues", expect: "list_issues" },
  { phrase: "close an issue", expect: "update_issue" },
  { phrase: "reply on an issue", expect: "add_issue_comment" },
  { phrase: "search for code across github", expect: "search_code" },
  { phrase: "find pull requests mentioning a bug", expect: "search_issues" },
  { phrase: "look up a github user", expect: "search_users" },
  { phrase: "read the details of one issue", expect: "get_issue" },
  { phrase: "details of one pull request", expect: "get_pull_request" },
  { phrase: "which pull requests are open", expect: "list_pull_requests" },
  { phrase: "approve a pull request", expect: "create_pull_request_review" },
  { phrase: "merge the pull request", expect: "merge_pull_request" },
  {
    phrase: "which files did the pull request change",
    expect: "get_pull_request_files",
  },
  {
    phrase: "did the checks pass on the pull request",
    expect: "get_pull_request_status",
  },
  {
    phrase: "bring the pull request branch up to date",
    expect: "update_pull_request_branch",
  },
  { phrase: "run a sql query", expect: "query" },
  { phrase: "list the tables in the database", expect: "list_tables" },
  { phrase: "show the columns of a table", expect: "describe_table" },
  { phrase: "go to a web address in the browser", expect: "browser_navigate" },
  { phrase: "press a button on the page", expect: "browser_click" },
  { phrase: "type text into a form field", expect: "browser_type" },
  { phrase: "take a picture of the page", expect: "browser_take_screenshot" },
  {
    phrase: "see the javascript console errors",
    expect: "browser_console_messages",
  },
  {
    phrase: "what network requests did the page make",
    expect: "browser_network_requests",
  },
  { phrase: "choose a value in a dropdown", expect: "browser_select_option" },
  { phrase: "go back to the previous page", expect: "browser_navigate_back" },
];

export type Ranker = (
  index: readonly ToolIndexEntry[],
  query: string,
  limit: number,
) => ToolIndexEntry[];

export const entryOf = (t: MeasuredTool): ToolIndexEntry => ({
  name: t.name,
  line: oneLine(t.description),
});

/**
 * A variant ranking for comparison: the same terms, but each term is weighted
 * by how rare it is in the index (inverse document frequency), so a word that
 * is in most descriptions ("repository", "file") counts for less than one in
 * a few ("screenshot", "merge").
 */
export const searchIndexIdf: Ranker = (index, query, limit) => {
  const terms = [...new Set(tokenizeQuery(query))];
  if (!terms.length) return [];
  const docs = index.map((e) => ({
    entry: e,
    name: tokenizeQuery(e.name),
    desc: new Set(tokenizeQuery(e.line)),
  }));
  const idf = (term: string) => {
    const df = docs.filter(
      (d) => d.name.includes(term) || d.desc.has(term),
    ).length;
    return df ? Math.log(1 + docs.length / df) : 0;
  };
  const scored = docs
    .map((d) => {
      let score = 0;
      for (const term of terms) {
        const w = idf(term);
        if (d.name.includes(term)) score += 3 * w;
        else if (d.name.some((n) => n.startsWith(term))) score += 2 * w;
        if (d.desc.has(term)) score += w;
      }
      return { entry: d.entry, score };
    })
    .filter((s) => s.score > 0);
  scored.sort(
    (a, b) =>
      b.score - a.score ||
      (a.entry.name < b.entry.name ? -1 : a.entry.name > b.entry.name ? 1 : 0),
  );
  return scored.slice(0, Math.max(1, limit)).map((s) => s.entry);
};

export const RANKERS: Record<string, Ranker> = {
  keyword: searchIndex,
  idf: searchIndexIdf,
};

export interface RecallResult {
  /** Cases whose expected tool is in the tool set. */
  cases: number;
  at1: number;
  at5: number;
  /** Phrases the expected tool was not in the first five for. */
  missed: string[];
}

export function measureRecall(
  rank: Ranker,
  tools: readonly MeasuredTool[],
  cases: readonly RecallCase[] = RECALL_CASES,
): RecallResult {
  const index = tools.map(entryOf);
  const names = new Set(tools.map((t) => t.name));
  const result: RecallResult = { cases: 0, at1: 0, at5: 0, missed: [] };
  for (const c of cases) {
    if (!names.has(c.expect)) continue;
    result.cases++;
    const top = rank(index, c.phrase, 5).map((e) => e.name);
    if (top[0] === c.expect) result.at1++;
    if (top.includes(c.expect)) result.at5++;
    else result.missed.push(c.phrase);
  }
  return result;
}
