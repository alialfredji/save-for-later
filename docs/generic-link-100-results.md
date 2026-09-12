# 100 live generic-link tests

These 100 public HTTPS URLs were saved through the authenticated API into the existing Docker PostgreSQL database. Search for the `generic-link-100` tag in the app. This list is fixed so the same URLs and item IDs can be inspected again.

| Result | Before extractor update | After extractor update |
|---|---:|---:|
| Complete | 71 | 86 |
| Partial | 17 | 14 |
| Failed | 12 | 0 |

The 10 Google News RSS article links remain partial because Google returns a JavaScript shell without article content to the server fetcher. Three Stratechery URLs and one Smashing Magazine URL require login. These limitations are visible on their saved records; the source URL remains available.

The `api/scripts/run-live-link-100.mjs` script can check status or retry partial records using the existing test token. The corpus is in `api/scripts/live-link-100.json`.

## Google News (10)

1. [Google News](<https://news.google.com/rss/articles/CBMitgFBVV95cUxQLWtPaDdia2ZaanF1Y1E2YTFHMGIwZmRHUTB2TldGUkM4SGdZRkNUN2drczcxNDhwQVNmOXprcHRETkw4aUt1NFl1ZnNpYWhZWjlBRXFxX2U1NE5MNVVyS1BjaDl6MmNmaTA5cnZuMVozY01iWEFHZlBNY3F2MGFoQ0FOTUhlTGZBM3B0ZjlNSHdkaGMwdGlJQTZiUUVPejhJS0NzSGFxejBqdjVNaHBtWHcwX1VSZw?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `112`.
2. [Google News](<https://news.google.com/rss/articles/CBMiiAFBVV95cUxPRnhiZV9mQ1ZvTV9OQWMzUWJjdGtmQnViZkpQR2hpblBqaloyb0o0Z0Jic3gwcFQzQjY4azNjMFlzeDR2bE9JMzNOOWRQR0ZldTZBYzhTak9hckRQZjUxTng2SE5YV2tLRU1md2FOV3oxZVpaX1Y5Z3VDeG1DMldRUDMzdkxiUjF50gGOAUFVX3lxTFBrb3oxUk1aNkNtUmV5UElrZEQ2dFpTaUtobUl0bEc1UU1vczZnQnNocDhiV1c1ZzBFOVJoVGxjYzFaUWJIX2xUTGlRS1dZdnRCbGExZzFMVTZtQTA1ZjdpeXFTa3Bpdm5mbEltMm9xYjA4RnVrM2lkNnMtd0d1RXNuanBUenVIbGxnSGlMc3c?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `113`.
3. [Google News](<https://news.google.com/rss/articles/CBMijAFBVV95cUxOYW55UlJEaUpSRTYyVTVUZTdsXzh6SjlnVlhyWm8yWUlURkFxV2E1U2dDb09raHNxai1SeFdzdjJDcHlvNGdWZ3hMN2FYb2hGdk1NSFEtMERyRThPbXNhNkxpSEdGamxBUFZvY21NSVZuWjlndHhUR25PTVItU0NlQ25Oel9qcEEwY1Zkbg?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `114`.
4. [Google News](<https://news.google.com/rss/articles/CBMihAFBVV95cUxPMjh3TW03YXZ0YUxjMG5HUTdEOVBTUzUyQlUwY2hDZTYxd0RfTmIxM29leXhXZDlNZ3FzTC1vNHl4NC1vTmFsMS1TN0h4cF9lMU13enlkUWJmQ3Vmc19yOE56ZFBQUzBFeUJrdEdpSTBkREVkWGxhR2h3cFduZ1lBNFFIVEo?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `115`.
5. [Google News](<https://news.google.com/rss/articles/CBMia0FVX3lxTE13SWFWZkNTNExfNXVOZjIyUVdRSG5wc05yVjQ4TkRHYjlfb0hwdnRmYWRZQjVRTzY3Qm1Ub19zU0Rwb3hqcmNPcjRMN3U4MzBZZHNscWlFWkR2OXQzTEVQd2pwSGNwaU01TElZ?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `116`.
6. [Google News](<https://news.google.com/rss/articles/CBMimwFBVV95cUxNLXpsbHNjZGNiYVZHaFV4NzZTaXJlUGVwRzlfcXVYMF9QZGhtQThNeWExZ3lUSEh3ZnZTQnhPNkI5c3p1dlpFbGtqd1M3Sk8za3gxcGNqaWhjUkVFb3hoQmc5bUlfWDdvaDFHVzl2RHRQUmh2QjF0S2FnTnpvWmZELUJXWkkyY0JtYllnNjlzUjNxUUtxSl9pbGZvTdIBoAFBVV95cUxOUFFUNUN2b195VGNDVXBKeEFsTFBmZ0xsaVhncUI0Q0tBdnNMbEd2T1VKdGpheHpRUE0tZFJkckU1OUdYTTVCSmNKQndHUjlPOXlubWNSVGlzUUc4R1lNYktVZWJ2Nkp5QXg0Y2gzRGtsdU1fLXVYdk1JVXZWTTRpYTdIR2VGaGhUM1ZqZkl1X1RpUlJfUW9VT3RzUFQwS3k3?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `117`.
7. [Google News](<https://news.google.com/rss/articles/CBMiuAFBVV95cUxNVXVjcjNmd2JCN1NLUWx4a3VyOEdiV2RzdHNYMGcwSnJrMmdrUHJPeUI5S1lKMkZQRkdldmRwdHZ2Z1pMQ3VuNWdnZVhHYkJwN3A0X2k4MEpScDk4Y1djcVdWNUJYSVE0UUxoQWJ0aHlITkVmSF9nRDd6ZDVqbTFwaU9FRDJ0VGhEak44eXJfdGwtczN5a0JneUllU1BIX181blFTYjI4SWtNR09LeGlKR1pTeG9UVWIy?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `118`.
8. [Google News](<https://news.google.com/rss/articles/CBMiWkFVX3lxTE9IN0ZXakIzTWdydWNsdVhrd3o5SWl1WU1WeW85WHFydS1qZkh6eTVkSzdUc1RoV0JlLUw5UkVVTUxaRWk4anNaTE5EeTNBSkVvRDlvc3N4Q1lsZw?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `119`.
9. [Google News](<https://news.google.com/rss/articles/CBMingFBVV95cUxQQ0dYMm9pR29oeVE1R0pFcWc1eFNmb1ZOM25FRkVhdFY2M1JFQ2l4Nmt5S1hxUWZ1TEZ1VS03NE1vWkowMWtnOW5HOTRvRlg2bEo1SDNfS01VMjV5LVJLVWY1NVEtdHE2aldqcWJNdzQxSE45MDZBQjBNQjRMLS1YbzJuVFJTbHNGRzJGS0s4VW1EbW5OUVdoMXRxckVEQQ?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `120`.
10. [Google News](<https://news.google.com/rss/articles/CBMidkFVX3lxTE9WNGtIWVFSb2ducVJCOUpwNDkzLXBseDV2R2ZRZTVKQVlMNDBsRHFseU5LTDg3Zl9xNUtybWFyM1psMFFSY0dSMWhCVDB5QXpDRDRuNk9mOWpnRi10UkZEeFQzN2RudERfX2ZTc0ZqYjRwUC00LUE?oc=5>) — Google News; **partial (CONTENT_NOT_FOUND)**; item `121`.

## Medium (15)

11. [Ego Lite: Making Browser Tasks Easier to Manage](<https://medium.com/ai-tools-in-practice/ego-lite-making-browser-tasks-easier-to-manage-3a43fd972dc2?source=rss------technology-5>) — Medium technology; **complete**; item `122`.
12. [AI Guardrails, Explained Simply: What They Are, the Kinds We Have, and Why AI Needs Them](<https://medium.com/@moraneus/ai-guardrails-explained-simply-what-they-are-the-kinds-we-have-and-why-ai-needs-them-19abbc4d9341?source=rss------technology-5>) — Medium technology; **complete**; item `123`.
13. [KV Cache, Prefix Caching, Prompt Caching, and Semantic Caching — Four Cache Layers in LLMs](<https://medium.com/@wasowski.jarek/kv-cache-prefix-caching-prompt-caching-and-semantic-caching-four-cache-layers-in-llms-8316952f18db?source=rss------technology-5>) — Medium technology; **complete**; item `124`.
14. [iPhone 18 Pro Max Price: Official Specs, Release Date, Regional Pricing, and Buying Guide](<https://medium.com/@Mybestreviews/iphone-18-pro-max-price-official-specs-release-date-regional-pricing-and-buying-guide-17830e5d020c?source=rss------technology-5>) — Medium technology; **complete**; item `125`.
15. [Is PDF a problem for AI?](<https://medium.com/codetodeploy/is-pdf-a-problem-for-ai-7d5e595b10d5?source=rss------technology-5>) — Medium technology; **complete**; item `126`.
16. [What Should Computer Science Students Learn When AI Can Already Write the Code?](<https://medium.com/@riny91/what-should-computer-science-students-learn-when-ai-can-already-write-the-code-7116e503ad3d?source=rss------programming-5>) — Medium programming; **complete**; item `127`.
17. [Virtual Machines (VMs) vs Docker Containers](<https://medium.com/@piyalidas.it/virtual-machines-vms-vs-docker-containers-3b58ef2d94f2?source=rss------programming-5>) — Medium programming; **complete**; item `128`.
18. [Can ChatGPT Actually Teach You Programming From Scratch?](<https://medium.com/@nursenameral/can-chatgpt-actually-teach-you-programming-from-scratch-4a7a33a23c2b?source=rss------programming-5>) — Medium programming; **complete**; item `129`.
19. [💻 What is an API?](<https://medium.com/@rexanik505560/what-is-an-api-03ef52ffad11?source=rss------programming-5>) — Medium programming; **complete**; item `130`.
20. [5 VS Code Extensions I Wish I Installed Sooner](<https://medium.com/@mayowaemmanuel870/5-vs-code-extensions-i-wish-i-installed-sooner-382dfd044df8?source=rss------programming-5>) — Medium programming; **complete**; item `131`.
21. [Production Architecture](<https://medium.com/@bekwagoro/production-architecture-d7deede8c19d?source=rss------design-5>) — Medium design; **complete**; item `132`.
22. [Thesis: 4 ways.](<https://medium.com/@soham.ganguly2003/thesis-4-ways-f2bfc7828099?source=rss------design-5>) — Medium design; **complete**; item `133`.
23. [Set Up a Pinterest Scraper for Pins and Boards](<https://medium.com/@bigiByte/set-up-a-pinterest-scraper-for-pins-and-boards-fe7589033ac6?source=rss------design-5>) — Medium design; **complete**; item `134`.
24. [Feelings Are the New Features: Why the Most Addictive Apps Sell Feelings, Not Features.](<https://medium.com/@dhairya.patel1104/feelings-are-the-new-features-why-the-most-addictive-apps-sell-feelings-not-features-6755c6feb79b?source=rss------design-5>) — Medium design; **complete**; item `135`.
25. [Getting Up Close: The Tales and Meanings Behind Iconic Logos](<https://medium.com/@raflyakbar/getting-up-close-the-tales-and-meanings-behind-iconic-logos-f96a2290af41?source=rss------design-5>) — Medium design; **complete**; item `136`.

## Newsletters (24)

26. [The AI safety vibe shift](<https://www.platformer.news/ai-safety-vibe-shift-coxon-anthropic/>) — Platformer; **complete**; item `137`.
27. [The AI warnings are coming from inside the lab](<https://www.platformer.news/openai-astra-warning-alignment-monitoring-pachocki/>) — Platformer; **complete**; item `138`.
28. [Google gets away with it](<https://www.platformer.news/google-ad-tech-antitrust-futility/>) — Platformer; **complete**; item `139`.
29. [The Hugging Face attack was worse than we thought](<https://www.platformer.news/openai-huggingface-metr-report-slowdown/>) — Platformer; **complete**; item `140`.
30. [How we built Grok Bot in a month | Roman Ugarte (SpaceXAI)](<https://www.lennysnewsletter.com/p/how-we-built-grok-bot-in-a-month>) — Lenny's Newsletter; **complete**; item `141`.
31. [🎙️ How I AI: GPT-6 Astra is a banger + Stripe’s AI playbook + Grok Bot vs. OpenClaw: why I replaced my entire agent stack](<https://www.lennysnewsletter.com/p/how-i-ai-gpt-6-astra-is-a-banger>) — Lenny's Newsletter; **complete**; item `142`.
32. [Build your own company brain: the enterprise AI playbook from Stripe’s engineering team | Sharadh Krishnamurthy](<https://www.lennysnewsletter.com/p/build-your-own-company-brain-the>) — Lenny's Newsletter; **complete**; item `143`.
33. [Why companies are becoming a series of loops | Anish Acharya (a16z)](<https://www.lennysnewsletter.com/p/why-companies-are-becoming-a-series>) — Lenny's Newsletter; **complete**; item `144`.
34. [Agency and Agents](<https://www.oneusefulthing.org/p/agency-and-agents>) — One Useful Thing; **complete**; item `145`.
35. [An opinionated guide to which AI to use to do stuff](<https://www.oneusefulthing.org/p/an-opinionated-guide-to-which-ai-b22>) — One Useful Thing; **complete**; item `146`.
36. [The twilight of the chatbots](<https://www.oneusefulthing.org/p/the-twilight-of-the-chatbots>) — One Useful Thing; **complete**; item `147`.
37. [What it feels like to work with Mythos](<https://www.oneusefulthing.org/p/what-it-feels-like-to-work-with-mythos>) — One Useful Thing; **complete**; item `148`.
38. [2026.37: Duo Threats](<https://stratechery.com/2026/duo-threats/>) — Stratechery; **complete**; item `149`.
39. [The iPhone Duo, The Intelligent Personal Hub, Apple Watch Audio Intelligence](<https://stratechery.com/2026/the-iphone-duo-the-intelligent-personal-hub-apple-watch-audio-intelligence/>) — Stratechery; **partial (LOGIN_REQUIRED)**; item `150`.
40. [OpenAI Does Math, Reward-Hacking, Meta Launches Personal Agent](<https://stratechery.com/2026/openai-does-math-reward-hacking-meta-launches-personal-agent/>) — Stratechery; **partial (LOGIN_REQUIRED)**; item `151`.
41. [Write Things Down](<https://stratechery.com/2026/write-things-down/>) — Stratechery; **partial (LOGIN_REQUIRED)**; item `152`.
42. [Get the Middle East out of my politics!](<https://www.noahpinion.blog/p/get-the-middle-east-out-of-my-politics>) — Noahpinion; **complete**; item `153`.
43. [Liberalism needs a new philosophy of immigration](<https://www.noahpinion.blog/p/liberalism-needs-a-new-philosophy>) — Noahpinion; **complete**; item `154`.
44. [AI keeps stubbornly refusing to take our jobs](<https://www.noahpinion.blog/p/ai-keeps-stubbornly-refusing-to-take>) — Noahpinion; **complete**; item `155`.
45. [America is still beating China in the AI race](<https://www.noahpinion.blog/p/america-is-still-beating-china-in>) — Noahpinion; **complete**; item `156`.
46. [AI, tools and transformation](<https://www.ben-evans.com/benedictevans/2026/9/3/ai-tools-and-transformation>) — Benedict Evans; **complete**; item `157`.
47. [Ways to think about token pricing](<https://www.ben-evans.com/benedictevans/2026/7/9/ways-to-think-about-token-pricing>) — Benedict Evans; **complete**; item `158`.
48. [Predicting AI job exposure](<https://www.ben-evans.com/benedictevans/2026/5/24/ai-job-exposure>) — Benedict Evans; **complete**; item `159`.
49. [How will OpenAI compete?](<https://www.ben-evans.com/benedictevans/2026/2/19/how-will-openai-compete-nkg2x>) — Benedict Evans; **complete**; item `160`.

## Other articles and documentation (36)

50. [LG responds to TV spying allegations](<https://www.theverge.com/tech/994333/lg-responds-to-tv-spying-allegations>) — The Verge; **complete**; item `161`.
51. [Trump is giving data centers a pass to pollute](<https://www.theverge.com/ai-artificial-intelligence/994112/ai-data-center-pollution-health-epa>) — The Verge; **complete**; item `162`.
52. [Laika’s stop-motion fantasy Wildwood looks so smooth](<https://www.theverge.com/entertainment/994314/tiff-2026-wildwood-stuffed-julian>) — The Verge; **complete**; item `163`.
53. [Where to preorder the iPhone 18 Pro and Pro Max](<https://www.theverge.com/gadgets/988337/iphone-18-pro-max-preorder-buy>) — The Verge; **complete**; item `164`.
54. [I spent $4,000 on a robot dog from China](<https://arstechnica.com/gadgets/2026/09/i-spent-4000-on-a-robot-dog-from-china/>) — Ars Technica; **complete**; item `165`.
55. [Some satellite companies still have an appetite for boutique launch services](<https://arstechnica.com/space/2026/09/some-satellite-companies-still-have-an-appetite-for-boutique-launch-services/>) — Ars Technica; **complete**; item `166`.
56. [Random rewards enrich classic game-theory insights](<https://arstechnica.com/science/2026/09/random-rewards-enrich-classic-game-theory-contests/>) — Ars Technica; **complete**; item `167`.
57. [Bouncy castle launches horrifying MRSA outbreak, striking 48 kids in Ireland](<https://arstechnica.com/health/2026/09/bouncy-castle-launches-horrifying-mrsa-outbreak-striking-48-kids-in-ireland/>) — Ars Technica; **complete**; item `168`.
58. [Introducing automatic remediation policies with Cloudflare CASB](<https://blog.cloudflare.com/casb-policies/>) — Cloudflare; **complete**; item `169`.
59. [1.1.1.1 now supports post-quantum DNSSEC, all 2,420 bytes of it](<https://blog.cloudflare.com/post-quantum-dnssec-1111/>) — Cloudflare; **complete**; item `170`.
60. [How we rebuilt Cloudflare Workers’ module registry for Node.js compatibility](<https://blog.cloudflare.com/workers-module-registry-nodejs/>) — Cloudflare; **complete**; item `171`.
61. [Automatic Key Exchange: faster, post-quantum secure origin handshakes for 45 billion daily connections (and counting)](<https://blog.cloudflare.com/automatic-key-exchange-for-origins/>) — Cloudflare; **complete**; item `172`.
62. [Building A UX ROI Case That Survives The Boardroom](<https://smashingmagazine.com/2026/09/building-ux-roi-case-survives-boardroom/>) — Smashing Magazine; **partial (LOGIN_REQUIRED)**; item `173`.
63. [The Death Of The Button: Why The Best Interface Is No Interface](<https://smashingmagazine.com/2026/09/death-button-why-best-interface-is-no-interface/>) — Smashing Magazine; **complete**; item `174`.
64. [The Many Faces Of September (2026 Wallpapers Edition)](<https://smashingmagazine.com/2026/08/desktop-wallpaper-calendars-september-2026/>) — Smashing Magazine; **complete**; item `175`.
65. [Rethinking Data Visualisation: A UX Approach To Dashboards That Actually Drives Decisions](<https://smashingmagazine.com/2026/08/rethinking-data-visualisation-ux-approach-dashboards/>) — Smashing Magazine; **complete**; item `176`.
66. [Introducing the MDN MCP server](<https://developer.mozilla.org/en-US/blog/introducing-mdn-mcp-server/>) — MDN; **complete**; item `177`.
67. [Under the hood of MDN's new frontend](<https://developer.mozilla.org/en-US/blog/mdn-front-end-deep-dive/>) — MDN; **complete**; item `178`.
68. [Image formats: Codecs and compression tools](<https://developer.mozilla.org/en-US/blog/image-formats-codecs-compression-tools/>) — MDN; **complete**; item `179`.
69. [A beginner-friendly guide to view transitions in CSS](<https://developer.mozilla.org/en-US/blog/view-transitions-beginner-guide/>) — MDN; **complete**; item `180`.
70. [IETF email infrastructure transition completed on 11 September](<https://www.ietf.org/blog/email-service-transition-2026-09/>) — IETF; **complete**; item `181`.
71. [Survey to gather input on ISE selection criteria](<https://www.ietf.org/blog/survey-to-gather-input-on-ise-selection-criteria/>) — IETF; **complete**; item `182`.
72. [IETF 126 Highlights](<https://www.ietf.org/blog/ietf126-recap/>) — IETF; **complete**; item `183`.
73. [Post-Quantum Authentication: Up Next](<https://www.ietf.org/blog/iab-pq-workshop-cfp/>) — IETF; **complete**; item `184`.
74. [Help Refine Data from Space Telescopes with Artifact InSPECtor - NASA Science](<https://science.nasa.gov/get-involved/citizen-science/help-refine-data-from-space-telescopes-with-artifact-inspector/>) — NASA; **complete**; item `185`.
75. [NASA's Chandra Spots Galactic Gem](<https://www.nasa.gov/image-article/nasas-chandra-spots-galactic-gem/>) — NASA; **complete**; item `186`.
76. [NASA’s SpaceX Crew-12 to Discuss Station Mission, Upcoming Return](<https://www.nasa.gov/news-release/nasas-spacex-crew-12-to-discuss-station-mission-upcoming-return/>) — NASA; **complete**; item `187`.
77. [NASA Boosts Open Science, Data Sharing with Artemis Accords - NASA](<https://www.nasa.gov/organizations/oiir/artemis-accords/nasa-boosts-open-science-data-sharing-with-artemis-accords/>) — NASA; **complete**; item `188`.
78. [Marketing ops as code: Automating events from planning to follow-up on GitHub](<https://github.blog/ai-and-ml/github-copilot/marketing-ops-as-code-automating-events-from-planning-to-follow-up-on-github/>) — GitHub Blog; **complete**; item `189`.
79. [GitHub Copilot app for Beginners: Using the diff, terminal, and browser](<https://github.blog/ai-and-ml/github-copilot/github-copilot-app-for-beginners-using-the-diff-terminal-and-browser/>) — GitHub Blog; **complete**; item `190`.
80. [GitHub availability report: August 2026](<https://github.blog/news-insights/company-news/github-availability-report-august-2026/>) — GitHub Blog; **complete**; item `191`.
81. [Project HydraFusion: Frontier quality via multi-model orchestration](<https://github.blog/ai-and-ml/github-copilot/project-hydrafusion-frontier-quality-via-multi-model-orchestration/>) — GitHub Blog; **complete**; item `192`.
82. [A compilation of W3C in Japan's 30th anniversary events](<https://www.w3.org/blog/2026/a-compilation-of-w3c-in-japans-30th-anniversary-events/>) — W3C; **complete**; item `193`.
83. [Making digital identity work across the Web: GDC 2026](<https://www.w3.org/blog/2026/a-global-digital-infrastructure-gdc-2026/>) — W3C; **complete**; item `194`.
84. [WOFF 1.0: a milestone on W3C’s journey of fonts on the web](<https://www.w3.org/blog/2026/woff-1-0-a-milestone-on-w3cs-journey-of-fonts-on-the-web/>) — W3C; **complete**; item `195`.
85. [Simplified task force enrollment and participant management](<https://www.w3.org/blog/2026/task-force-participation-management/>) — W3C; **complete**; item `196`.

## Hacker News (15)

86. [Nvidia is the central bank of AI (economist.com)](<https://news.ycombinator.com/item?id=49673098>) — Hacker News; **complete**; item `197`.
87. [A Mathematical Framework for Transformer Circuits (2021) (transformer-circuits.pub)](<https://news.ycombinator.com/item?id=49672365>) — Hacker News; **complete**; item `198`.
88. [IKEA made a mod for Skyrim \[video\] (youtube.com)](<https://news.ycombinator.com/item?id=49639647>) — Hacker News; **complete**; item `199`.
89. [Fuck it, make it anyway (joelotter.com)](<https://news.ycombinator.com/item?id=49671329>) — Hacker News; **complete**; item `200`.
90. [Retrospectively Reverse-Engineering Apple's Neural Engine (eiln.github.io)](<https://news.ycombinator.com/item?id=49670032>) — Hacker News; **complete**; item `201`.
91. [LRU is harder to beat than the KV-cache papers suggest (github.com/gauravapiscean)](<https://news.ycombinator.com/item?id=49643543>) — Hacker News; **complete**; item `202`.
92. [A misalignment of AI in mathematics (mathandai.org)](<https://news.ycombinator.com/item?id=49662371>) — Hacker News; **complete**; item `203`.
93. [The Worst Spam Emails: Inside iLands' AI Agent Hustle (tedium.co)](<https://news.ycombinator.com/item?id=49671159>) — Hacker News; **complete**; item `204`.
94. [I spent $220 on Google app ads and 60% of the installs were robots (dayzlegame.com)](<https://news.ycombinator.com/item?id=49662990>) — Hacker News; **complete**; item `205`.
95. [Ask HN: What default model do you use and why?](<https://news.ycombinator.com/item?id=49672966>) — Hacker News; **complete**; item `206`.
96. [Moby-Dick and the Indefinite Sublime: On facing the white page (yalereview.org)](<https://news.ycombinator.com/item?id=49626140>) — Hacker News; **complete**; item `207`.
97. [Overshoot: The World Is Hitting Point of No Return on Climate (yale.edu)](<https://news.ycombinator.com/item?id=49671460>) — Hacker News; **complete**; item `208`.
98. [A Design Space Exploration of Async/Await (brown.edu)](<https://news.ycombinator.com/item?id=49626718>) — Hacker News; **complete**; item `209`.
99. [Performance of WebAssembly Runtimes in 2026 (00f.net)](<https://news.ycombinator.com/item?id=49623933>) — Hacker News; **complete**; item `210`.
100. [Great Lakes sturgeon may be 400 years old:Scientists rethinking how to save them (cbc.ca)](<https://news.ycombinator.com/item?id=49624456>) — Hacker News; **complete**; item `211`.

