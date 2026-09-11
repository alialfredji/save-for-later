> **Historical product notes:** References to Supabase describe the former
> implementation. Do not use this document for current setup or deployment;
> follow the root README and `docs/phone-testing.md`.

- Get inspiration from the sibling `share-inbox` project, but never copy any code.
- For youtube, they should be providing us the transcripts in the videos. But for shorts look how its done in the project above.
- For tiktok, twitter and instagram. We need to use apple speech recognition. Note sure how we handle it on webapp and chrome extension. 
- Every processing should happen on the device before we send and save it.
- User should always have everything stored in local storage and we mark anything that is uploaded and synced with th server/supabase so we know what is just local and what need to be stored. I see it kind of a queue we have in the client/mobile/browser that checks for notes that is not published or saved so we have the latest status about them in the server and never lose anything. 

A bit of why I want this tool and why I want to build it, and it's— Basically I want a space for myself whenever I find something interesting that I want to save, I want to. Save it somewhere. So I can read it later. You know, there's all the other platforms, all their— that have their own saved environment, so like if you look at Instagram, TikTok, Substack, LinkedIn, whatever you think of, you save it in this specific platform, and you never go back. And I want to have one gathering point for everything that I want to save and read, or maybe save for later, or save to be remembered to use it later. Maybe it's like a concept, or anything that is so valuable for me, but yeah, it's like save for reading, save for copying, save for repurposing, save for any new idea or, you know, the idea is also to be able to add new notes to whatever I save. When I save them, so it's like there is a separation between the content that I actually saved and the notes that I had. Sometimes it's just, oh, read this because— or I like this approach on this article, or I like this approach on this LinkedIn post, and I like the way they create the images, and I want to copy it to save it so I can reference it later and create our own analog. And yeah, and then it's like I want a space where I can really focus on things that are related to content. Because it's like, yeah, we all need some content, we want to repurpose, or we want to copy, or we like something, or there's concepts in the way we write, or in the way we produce content, or yeah, whatever that could be. And I think, never mind. But yeah, I will also have— or would like to— like the idea is, I got an idea I want to save it, okay? I want to dictate it. I want to note it. Because now I use voice notes for example, the voice notes application, but I use it for most of our purposes. And then the voice notes doesn't include only things related to content and/or information that I have found. Or like ideas. So I need the space for that, like, oh, I open, add a new note, and I can either type it, or I can dictate it, and I can should be able to— like it should be the bare minimum. I don't need much. It's like opening Apple Notes, writing whatever I have on my mind, or saying whatever I have on my mind, and then save it. Maybe add some tags to it, so you get suggested some tags that we use in the entire environment, and then just use it. Or I can just create new ones. And I guess this is some background why I'm doing what I'm doing, because I don't feel like every platform is doing the job pretty well. And if I use— if I use— if I use— if I use Obsidian, for example, it doesn't contain— The. When I save things there, it also becomes a mess. It doesn't extract the information in a good way. So when it comes to, like, the different platforms, every platform has different types of formats, and we need to. Think through each of these formats, how we extract the data. For example, when it comes to YouTube, it's pretty easy because they provide the transcript in the video. But when it comes to platforms like TikTok or Instagram or, yeah, maybe X or places, that also have video, but we need to extract the transcript by processing the video. And of course, not every video has a transcript. That's a given. So we just have that in mind. And yeah, and each platform has different ways of— different ways of. Creating content. Some are short, some are long, some are articles, some are just images, some are just text, some are just video. It's like, depends. But yeah, this is some background I just wanted to add to extend the context. 

I also want us to sketch on the design, so I see the visual of how the application will look like. Of course, it's basic; it doesn't need to be complicated, but at least it's part of the plan. We know the entire application, how it looks like, or should look like, both the mobile application and the Chrome extension, the web app, just so we have a mutual understanding. of what we're trying to achieve. 

Make sure todo the needed research to make the most seamless experience. I know we have built the sibling `share-inbox` project and we could take inspiration from there one how to processes any type of link. We should make sure to see if there is other opportunities and options that would make it even better and bullet proof.

We always aim for simplicity and only having what we need. Never overengineer. 

We should also consider security, quality, performance, reliability and maintainability when working.

I should always get a report on how to test any implementation we do, step by step and also get a report of what got integrated.

I don't like getting walls of text and don't want to be overwhelmed by big, gigantic text. I like visual summaries, reports and short and concise but still informative so I know what have happened. Don't skip important details. If we could get reports as html when need that would be good so we can improve the understanding for me.

Any decision, tradeoff, pivot, addon or whatever that goes away from the plan or what we agreed on need to be reported and documented so we know.

Keep a changelog of everything we change at each iteration so we see the entire lifecycle of the product.

When we do the tasks, we need to work with one platform at a time. So in the note ./LINKS.md we should have all the platform we want to focus on.

- To start with we only have user with userId 1. No login. Its only me. When we think about commercialize this we can build it further with auth.

- allow me to add by link
- Allow me to draft note. Both with text and voice. When it comes to voice use https://groq.com/ and tell me when you need the api key.

- For every extraction we do whether its on mobile or on web/chrome. We need to make sure to utilize the users current session and cookie to retrieve the information. If we already int he browser and can get the useful information right away, no need todo extra job. 

- The dashboard shoule be a really minimalistic dashboard shoulding list of all the items sorted by latest first.
- Allow to filter by platform.
- Allow to filter by tag.

- Allow me to add my own notes to an item before saving it
- Allow me to add my own

- A referenced notebook sketch was not included in this repository. Recover it
  separately before using these historical notes for design work.

But I see the app containing these pages and we need to think in pages too:
- Main dashboard. Showing all stored links, items, notes. We should be able to filter by platform or tag. We should also be able to sort the list based on latest added first. We also should have a button to create new.


When working with iOS mobile, we need to have safe areas into consideration.
We should also think about keyboard and scrolls and how the entire experience will be. For example when creating a note or editing. I should be able to scroll.

Always each item is like an apple note. It can contain different types of data points like title, text, transcript, my note etc. We should be able to group those things and I can modify any of those seperately. Transcript shouldn't take the entire screen, we should compact it into a section of its self and can click to expand it.

- When it comes to content saved from other platforms, it can contain a title, 

- I want to be able to copy any text from any note and use it
- I want to be able to copy any link to the resource

- We need to store the data in some db like postgres or anything for consistency. We can aim to start with supabase.

- We should always use the ./.agents/skills/design-taste-frontend skill for styling the product.

- So the idea is to have both mobile app and chrome extension. But I believe we start with the mobile app work but we keep the features and plan for the chrome extension too. Keep in mind that what every we can do in the mobile app should be possible with the chrome extension. Lastly I believe we should have a webapp were we could visualize everything similar to how we could do it in mobile and chrome extension.
For the chrome extension I see it be a side to the right, showing all our items etc and what we are currently saving.

The mobile app should feel very native. Slides, animations and it should feel modern as if it was built in 2027. But still minimalistic, high level of user experience and engagement.

I should be able to delete a note.
I should be able to edit a note.

We need to make sure to setup AI context files, AGENTS.md in root and nested to help guide the AI agents to work int he project in the best ways.

We need to work more pragmatic and follow practices from the pragmatic developer book so we don't mess up the project.

We need to have checks like linting, security, code quality and tests were its needed.

We need to work with incremental commits so we can follow the progress and fallback to older version if anything fails.

We need to map out the entire plan for the projects so we can iterate through it step by step and in smaller chunks. Make sure to break things down to smaller tasks.

We should document the tool with visuals and make sure to help me stay on top of everything so I know what the project is all about, how its built and each of its components so we don't mess it up.

We never use outdated version of packages. We always aim to install the latest.

We mainly focus on iOS in the beginning for mobile. I will be using it on my own iphone and the tool is mainly for me to start with.

When we test with each platform/link, we need to run multiple iterations and different senarios to see were it can fail. We write tests for them but also make sure to test it live on mobile, on chrome and on web. We have computer use enabled. You also have xcode and the full mobile experience. I could also connect my iphone and we can test from there too.

When we extract content from a social share or link (youtube, linkedin, substack, twitter, instagram, reddit, threads, etc). We should always extract all images, all text, all transcripts, link to content, comments if possible, link to video (never download a video, but only extract the transcript).

We have tools like yt-dlp that we could try to use for chrome extension or mobile app. I am not sure how well it works and if it will work in any scenario. Not sure whether it will work for mobile either.

User workflows

- Find something interesting on social channel, dump it to repurpose or use in my content creation. Sometimes I add notes to each so I know what it is
- Find something interesting to read, dump it to read later. Sometimes I add notes to each so I know what it is.
- I get a thought, idea I want to dump it quickly with voice or note. A place were I could just dump things would be great.
- I may want to add tags to the items so I can categorize them
- I should be able to edit text or anything in anything we save.
- I want to be able to open ChatGPT codex and query what I have in the tool to write the next tweet or post. The idea it would be through an MCP
- I want to be able to copy any text or any link.
- I want to be able to export the entire item/note as markdown.
- I should be able to delete a note.
- I should be able to edit a note.
- I may have some more workflows but this is what I come up with
