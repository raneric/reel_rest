---
title: ReelRest privacy policy
---

# ReelRest privacy policy

_Last updated: December 17, 2026_

ReelRest is a Chrome extension that lets you set a daily time limit for social media sites and blocks a site once its limit is reached. This policy explains what data the extension handles and where that data goes.

**In short:** ReelRest has no servers, no accounts, no analytics and no ads. Your data stays in your browser, or in your own Chrome sync if you use it. The developer never receives it, and it is never sold or shared.

## What ReelRest stores

The extension stores the following in your browser (`chrome.storage.local`):

- **Your settings:** the sites you limit, their daily limits, the warning time and the reading topics you chose.
- **Time used:** the minutes you spent on each limited site today, plus a 90-day history per site for the stats view.
- **Reading suggestions:** recent article titles, summaries and links from the Medium topics you picked, and which suggestions you have seen, opened or dismissed. This is used to vary what you are shown.
- **A random device ID.** It is generated on install and only used to keep each device's usage separate in Chrome sync. It is not linked to you.

ReelRest does **not** store the pages you visit. It only records minutes for the sites in your own limit list.

## How ReelRest uses your browsing activity

To count time, the extension reads the URL of the tab you are currently looking at and checks whether it belongs to a site in your limit list. It also notes whether you are active or idle, so time doesn't count while you are away. This check happens on your device. URLs are not saved as history and are never sent anywhere.

## Chrome sync

If you are signed in to Chrome with sync turned on, ReelRest uses `chrome.storage.sync` to copy your settings, each device's minutes for today and the last 29 days of per-site usage to your other Chrome browsers. This is what lets a limit apply across your devices. That data travels through Google's Chrome sync service under your Google Account. It is not accessible to the developer.

## Network requests

ReelRest only contacts Medium (medium.com and its image servers):

- To get reading suggestions, it downloads Medium's public RSS feeds for the topics you chose (for example `https://medium.com/feed/tag/philosophy`). It does this at most once a day per topic, and when you add a topic.
- The block page shows those articles' cover images, loaded from Medium's image servers without a referrer.
- If you open a suggested article, you are taken to that article's website like any other link.

These requests carry no data from ReelRest about you or your usage. Medium's own privacy policy applies to its websites.

## What ReelRest does not do

- It does not collect, sell, rent or share personal data.
- It does not use analytics, tracking or advertising.
- It does not send your usage or browsing data to the developer or to any third party.
- It does not use data for creditworthiness, lending or any purpose unrelated to its single purpose.

## Your control over your data

- **Reset usage:** clear today's counted time for a site in the extension's options.
- **Change or remove** limited sites and reading topics at any time in options.
- **Delete everything:** uninstalling ReelRest removes all of its data from that browser. Data held in Chrome sync can also be cleared from your Google Account's Chrome sync settings.

## Children

ReelRest is a general-purpose tool and does not knowingly collect information from children.

## Changes to this policy

If this policy changes, the new version will be published at this address with a new "Last updated" date.

## Contact

For questions about this policy, open an issue at <https://github.com/raneric/reel_rest/issues>.
