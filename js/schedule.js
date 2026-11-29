const list = document.getElementById("schedule-list");

const stages = [
  {
    date: "25 DEC 2026",
    label: "1ST QUALIFIER",
    title: "1st UBWC Qualifier",
    description: "Open to eligible teams. The top 10 teams qualify for the main event and are removed from the 2nd Qualifier.",
    result: "TOP 10 QUALIFY",
    parts: [
      ["Part 1", "https://lichess.org/tournament/rxkv3IfU"],
      ["Part 2", "https://lichess.org/tournament/MPhUPBIJ"],
      ["Part 3", "https://lichess.org/tournament/yiEJzhgN"]
    ]
  },
  {
    date: "27 DEC 2026",
    label: "2ND QUALIFIER",
    title: "2nd UBWC Qualifier",
    description: "Open to teams that have not already qualified in the 1st Qualifier. The top 10 teams qualify for the main event.",
    result: "TOP 10 QUALIFY",
    parts: [
      ["Part 1", "https://lichess.org/tournament/XAUPCnwz"],
      ["Part 2", "https://lichess.org/tournament/PLtCiRCL"],
      ["Part 3", "https://lichess.org/tournament/IXZos4Vf"]
    ]
  },
  {
    date: "28 DEC 2026",
    label: "QUARTERFINALS",
    title: "UBWC Quarterfinals",
    description: "The 20 qualified teams compete. The best 15 teams advance, based on the combined results of all three Battles.",
    result: "TOP 15 ADVANCE",
    parts: [
      ["Part 1", "https://lichess.org/tournament/CMqXL3rZ"],
      ["Part 2", "https://lichess.org/tournament/lGBX"],
      ["Part 3", "https://lichess.org/tournament/3qEVeH0S"]
    ]
  },
  {
    date: "29 DEC 2026",
    label: "SEMIFINALS",
    title: "UBWC Semifinals",
    description: "The 15 remaining teams compete for 10 places in the three-day final. Results from all three Battles are combined.",
    result: "TOP 10 ADVANCE",
    parts: [
      ["Part 1", "https://lichess.org/tournament/RRBTT7eI"],
      ["Part 2", "https://lichess.org/tournament/k7JlEBQi"],
      ["Part 3", "https://lichess.org/tournament/jud0icfm"]
    ]
  },
  {
    date: "30 DEC 2026",
    label: "FINALS · DAY 1",
    title: "UBWC Finals — Day 1",
    description: "The 10 finalist teams begin the final series. Team results from the three final days determine the UBWC Team Champion.",
    result: "FINAL",
    parts: [
      ["Part 1", "https://lichess.org/tournament/6I8ajpaT"],
      ["Part 2", "https://lichess.org/tournament/JgKPrP"],
      ["Part 3", "https://lichess.org/tournament/bQLBHJp5"]
    ]
  },
  {
    date: "31 DEC 2026",
    label: "FINALS · DAY 2",
    title: "UBWC Finals — Day 2",
    description: "Second day of the final series. All three Battles count towards the overall team championship.",
    result: "FINAL",
    parts: [
      ["Part 1", "https://lichess.org/tournament/oqHk4HzB"],
      ["Part 2", "https://lichess.org/tournament/WLzWjhld"],
      ["Part 3", "https://lichess.org/tournament/jetAzugl"]
    ]
  },
  {
    date: "01 JAN 2027",
    label: "FINALS · DAY 3",
    title: "UBWC Finals — Day 3",
    description: "The final three Battles complete the team championship. The team with the highest combined score over all three final days becomes UBWC Team Champion.",
    result: "CHAMPIONS CROWNED",
    parts: [
      ["Part 1", "https://lichess.org/tournament/JzL3cztu"],
      ["Part 2", "https://lichess.org/tournament/UrGza2dg"],
      ["Part 3", "https://lichess.org/tournament/zkuJ0MHw"]
    ]
  }
];

if (list) {
  list.innerHTML = stages.map(stage => `
    <article class="timeline-item">
      <div class="date"><small>${stage.label}</small>${stage.date}</div>
      <div>
        <h3>${stage.title}</h3>
        <p>${stage.description}</p>
        <div class="schedule-parts">
          ${stage.parts.map(([label, url]) => `<a class="button ghost" href="${url}" target="_blank" rel="noopener">${label} ↗</a>`).join("")}
        </div>
      </div>
      <div class="result">${stage.result}</div>
    </article>
  `).join("");
}