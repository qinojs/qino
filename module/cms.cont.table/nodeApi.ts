import type { Node } from "@qino/qino/cms";

export default async function (node: Node, vars: Record<string, unknown>): Promise<void> {
  if (await node.access() < 2) return;

  // unset is 2, as render() shows it
  const cols = Math.min(Math.max(1, Number(node.settings.cols()) || 2), 15);
  const rows = Math.min(Math.max(1, Number(node.settings.rows()) || 2), 300);

  const { do: $do } = vars;
  const reverse = node.settings.direction(); // bottom-up: the last row shown is row 0
  const row = Number(vars.row);
  const col = Number(vars.col);

  /** Moves a cell's text in every language; `clear` empties the cell it leaves. */
  const move = async (from: string, to: string, clear = false) => {
    const text = await node.text(from);
    for (const lang of node.app.languages.all) {
      await node.text(to, lang, await text.lang(lang).get());
      if (clear) await node.text(from, lang, "");
    }
  };

  if ($do === "rowRem") {
    for (let r = reverse ? rows - 1 - row : row; r < rows; r++)
      for (let c = 0; c < cols; c++) await move(`${r + 1}_${c}`, `${r}_${c}`); // the last row takes what no row holds: nothing
    node.settings.rows(Math.max(1, rows - 1));
  }

  if ($do === "rowAddAfter" && rows < 300) { // at the maximum the last row would drop out of sight
    const after = reverse ? rows - 2 - row : row;
    for (let r = rows - 1; r > after; r--)
      for (let c = 0; c < cols; c++) await move(`${r}_${c}`, `${r + 1}_${c}`, true);
    node.settings.rows(rows + 1);
  }

  if ($do === "colRem") {
    for (let r = 0; r < rows; r++)
      for (let c = col; c < cols; c++) await move(`${r}_${c + 1}`, `${r}_${c}`);
    node.settings.cols(Math.max(1, cols - 1));
  }

  if ($do === "colAddRight" && cols < 15) {
    for (let r = 0; r < rows; r++)
      for (let c = cols - 1; c > col; c--) await move(`${r}_${c}`, `${r}_${c + 1}`, true);
    node.settings.cols(cols + 1);
  }
}
