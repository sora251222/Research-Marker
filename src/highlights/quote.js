/** マーカーの文章。利用者が直していれば直した文章、なければ取り出したままの文章（元の quoteText は常に残す） */
export function displayQuote(highlight) {
  return highlight.quoteCorrected || highlight.quoteText;
}
