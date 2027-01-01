# Home details load when opened

Status: accepted.

The approved Home puts project continuation before analytics. Loading the existing analytics
components in Home also starts their reads even when the person only wants to resume a project.

Use the existing lazy modal host for Usage and time and Report. Keep project status derived from
terminal runtime and chat stores; terminal waiting is not evidence of a permission request.
News highlights belong to bundled release metadata and fall back to that entry's notes.

Keeping every widget mounted but hidden was rejected because it would retain startup reads.
A second analytics data layer was rejected because the existing cards already own that flow.

Consequences: analytics components mount when the window opens. Lessons and news are available only through Learn Alethe. Reporting sends only explicitly listed form fields via URL.
