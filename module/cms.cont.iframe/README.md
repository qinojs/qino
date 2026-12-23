# cms.cont.iframe

Shows another page inside this one: a booking tool, a form, a map. For YouTube and Vimeo take
[cms.cont.video.embed](../cms.cont.video.embed/).

| setting      | meaning                                                                            |
|--------------|------------------------------------------------------------------------------------|
| `url`        | address of the page; the settings panel also takes the provider's `<iframe …>` code |
| `min-height` | a CSS value, plain numbers are pixels; `30rem` unless `ratio` is set               |
| `max-height` | the same, for a frame with `ratio` or one that grows; `min-height` wins over it    |
| `max-width`  | the same; empty for the full width                                                 |
| `ratio`      | `16/9`, `4/3`, `1/1` or `9/16`, for content that scales                            |

The title of the content names the frame for screen readers, else the host does. The page's origin is
added to `frame-src` of the CSP. Of a pasted code only address and height are taken,
its width is mostly just an example.

Many pages forbid being embedded (`X-Frame-Options`, `frame-ancestors` in their CSP); the browser then says so
in the frame.

A frame cannot know how high its page is, unless both sides help: `frame-sizing: content-height`
(Chrome 154) lets it grow with a page that carries

```html
<meta name="responsive-embedded-sizing" content="allow-origins=https://your-site.example">
```

Everywhere else it is `min-height` high and scrolls.

The page is loaded with ours, so its owner learns of every visitor; that belongs in the privacy policy.
