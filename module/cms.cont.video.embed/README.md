# cms.cont.video.embed

A YouTube or Vimeo video: paste its link in the settings. For a video file of your own, take
[cms.cont.video](../cms.cont.video/).

| setting    | meaning                                                                       |
|------------|-------------------------------------------------------------------------------|
| `url`      | the link as copied from the browser; its start time (`t`) is kept             |
| `ratio`    | empty (default) for the video's own, or `16/9`, `4/3`, `1/1`, `9/16`          |
| `consent`  | load the player only after a click                                            |
| `controls` | show the controls, on by default; hiding them on Vimeo takes a paid plan      |
| `autoplay` | start by itself; browsers often block it unless `muted`; only with `consent` off |
| `muted`    | play without sound                                                            |
| `loop`     | start again at the end                                                        |

The server asks the provider once per link for the format and title of the video (oEmbed) and keeps the
answer in the settings under `info`. An editor's page waits for it, a visitor's never does. A private
video gets no answer: 16/9, unless `ratio` says otherwise.

The title of the content, else the video's, names the player for screen readers and shows above the
button.

Without `consent` the provider learns of every visitor who sees the page, which belongs in the privacy
policy. With it the page holds the player in a `<template>`: the provider hears nothing before the
click. YouTube is embedded from youtube-nocookie.com, Vimeo with `dnt=1`. The module adds `frame-src`
of the provider to the CSP, only on pages with such a video.

Only the link is stored, never the player's address. [embed.js](pub/embed.js) turns link and settings
into it on every render, so a provider that changes its player, or a new provider, is a change there
and no content has to follow.
