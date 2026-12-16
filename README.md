# Solana 1H Bars Sprint Bot

[![make.fun](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![rank](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/Tienne0809/solana-1h-bars-sprint-bot/rank.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)
[![reward](https://make.fun/badge/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397/Tienne0809/solana-1h-bars-sprint-bot/reward.svg)](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397)

An entry for the [make.fun bounty](https://make.fun/bounty/u-vinzsenzo-solana-1h-bars-sprint-7b8f6397): a deterministic hourly-bars trading bot for the Solana universe (FARTCOIN, JITOSOL, POPCAT, RAY, SOL, WETH, WIF), ranked by net PnL over the forward window.

`main.ts` seeds a diversified basket on the first tradable bar, then every 12 bars rotates into the strongest names by multi-horizon momentum and trend normalized by realized volatility, holding cash when nothing clears its score threshold. A drawdown guard halves exposure after an 8% peak-to-trough fall.
