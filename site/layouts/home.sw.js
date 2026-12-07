{{- /* The service worker, at the site root (/sw.js, /singing-practice/sw.js on Pages), made only for the default language's home page (hugo.toml). It is the script assets/js/sw.ts with the build's config written in: the pages to fetch at install, from every page of every language Hugo builds, so a page added to content/ or layouts/ is in the list without anyone editing it; the paths all go through relURL and RelPermalink, so the base path of the deployment is in them. The fingerprinted scripts and stylesheets are not listed here: the worker reads them from the pages (assets/js/offline.ts). The cache name carries the release version (HUGO_RELEASE_VERSION, set by the release workflow); a local build has none, so it carries the time of the build and a rebuild never meets the cache of the one before. See docs/shell.md#offline. */ -}}
{{- $pages := slice -}}
{{- $homes := slice -}}
{{- range hugo.Sites -}}
  {{- with .Home.OutputFormats.Get "html" }}{{ $homes = $homes | append .RelPermalink }}{{ end -}}
  {{- range .Pages -}}
    {{- with .OutputFormats.Get "html" }}{{ $pages = $pages | append .RelPermalink }}{{ end -}}
  {{- end -}}
  {{- /* The pages of content/ (library, plan, studio...) are `build.list: never`, so they are in no page collection; they are found by their files. */ -}}
  {{- $site := . -}}
  {{- range readDir "content" -}}
    {{- if and (not .IsDir) (strings.HasSuffix .Name ".md") -}}
      {{- with $site.GetPage (index (split .Name ".") 0) }}{{ with .OutputFormats.Get "html" }}{{ $pages = $pages | append .RelPermalink }}{{ end }}{{ end -}}
    {{- end -}}
  {{- end -}}
{{- end -}}
{{- $config := dict
  "version" (getenv "HUGO_RELEASE_VERSION" | default (printf "dev-%d" now.Unix))
  "scope" ("" | relURL)
  "worker" ("sw.js" | relURL)
  "homes" (sort $homes)
  "pages" (sort ($pages | uniq))
  "manifest" ("samples/strudel.json" | relURL) -}}
{{- with resources.Get "js/sw.ts" | js.Build (dict "target" "es2022" "format" "iife" "minify" true "defines" (dict "WORKER_CONFIG" ($config | jsonify))) -}}
{{ .Content | safeJS }}
{{- end -}}
