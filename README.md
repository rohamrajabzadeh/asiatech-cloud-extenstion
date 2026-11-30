# Asiatech Cloud Server Monitor (Chrome extension)

A Chrome extension for the [Asiatech Cloud](https://my.cloud.ir) panel. It lists every server on your account with its remaining traffic, days until renewal, estimated time until the traffic runs out, and a recharge suggestion. You can also buy traffic packages and power servers on without leaving the popup.

The UI is in Persian (RTL) and uses the Vazirmatn font.

## Features
- **Account overview:** owner name and email, wallet balance and how many days it lasts at the current pay-as-you-go spend, plus counts of urgent / soon / healthy servers.
- **Per server:** traffic progress bar, daily usage, ETA until the traffic package runs out, days until renewal and a suggested action (traffic package size, renewal only, or nothing needed).
- **Filters:** all, needs action, monthly plans, pay-as-you-go.
- **Actions:**
  - **Server page:** opens the server in the panel (`/datacenter/iaas/view/<id>`).
  - **Buy traffic package:** shows the panel's own package list and prices, preselects the suggested size, and shows the wallet balance before and after. Nothing is charged until you confirm.
  - **Power on:** only for servers that are off, with a confirmation step.
- **Large window mode:** Chrome limits extension popups to 600 px in height. The ⛶ button opens the extension in a larger window.
- **Offline cache:** when no panel tab is open, the last snapshot is shown.

## Install
1. Clone this repository or download it as a ZIP.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the repository folder.
4. Pin the extension.

After pulling updates, press the reload button (↻) on the extension card.

## Usage
Log in at `my.cloud.ir` in any tab, then open the extension. It reads the panel's own login token from that tab and talks only to `bss.asiatech.cloud`. The token is never stored by the extension or sent anywhere else.

## How it decides
| Item | Rule |
|---|---|
| Usage rate | Calculated from snapshots taken each time you open the extension (one point per 30 min, kept for 7 days). Until then: traffic used this cycle ÷ days since renewal (monthly counters reset at every 30-day renewal). |
| Urgent (red) | Less than one day of traffic left or under 5%, ≤ 2 days to renewal, or the server is off. |
| Soon (orange) | Less than 3 days of traffic left or under 15%, or ≤ 5 days to renewal. |
| Package suggestion | Covers up to 7 days or until renewal, whichever comes first (leftover traffic is lost at renewal). Smallest sufficient package of 100 GB / 200 GB / 1 / 3 / 5 TB. |
| Wallet | Pay-as-you-go traffic × 1,250 toman/GB. Below 3M toman is red, below 6M is orange. |

## Development
`dev-preview.html` renders the popup with sample data and stubbed Chrome APIs. Serve the folder with any static server (for example `python3 -m http.server`) and open it in a browser.

## Credits
- Font: [Vazirmatn](https://github.com/rastikerdar/vazirmatn) by Saber Rastikerdar, SIL Open Font License 1.1.
- Asiatech Cloud logo belongs to Asiatech; included for personal use only.
