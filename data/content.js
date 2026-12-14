/* All site content lives here. Edit this file to update the website.
   Publications: newest first. type is "j" (journal article), "pre" (preprint),
   "ch" (book chapter) or "conf" (conference). c is the citation count. */
window.SITE = {
  me: "Davarpanah, R.",
  metricsSource: "Citation figures from Google Scholar, December 2026.",
  metrics: [["69", "citations"], ["4", "h-index"], ["4", "journal articles"], ["7", "countries of co-authors"]],

  links: [
    { id: "orcid", label: "ORCID", url: "https://orcid.org/0000-0001-7932-3141" },
    { id: "scholar", label: "Google Scholar", url: "https://scholar.google.com/citations?user=nRksePcAAAAJ" },
    { id: "rg", label: "ResearchGate", url: "https://www.researchgate.net/profile/Rouhollah-Davarpanah-2" },
    { id: "github", label: "GitHub", url: "https://github.com/rouhollahdavarpanah" },
    { id: "linkedin", label: "LinkedIn", url: "https://linkedin.com/in/rouhollah-davarpanah" }
  ],

  themes: [
    { c: "food", k: "PhD core", lead: true, h: "Elevated CO₂ in SWAT+", p: "Rising CO₂ changes how crops open their stomata and build leaf area, and so how much water they use. I work on how SWAT+ represents these effects so that long term hydrological projections stay reliable as CO₂ keeps rising.", t: ["SWAT+", "Fortran", "Crop physiology"] },
    { c: "water", k: "Crops and irrigation", h: "Crop water use and yield", p: "From irrigation scheduling to field and basin scale crop modelling, I study how management and climate shape wheat yield and water use indicators.", t: ["AquaCrop", "SWAT", "Irrigation"] },
    { c: "co2", k: "Climate", h: "Choosing climate models that fit", p: "Ranking CMIP6 models for precipitation across Iran with relative importance metrics, compromise programming and Jenks classification, then projecting precipitation change under three SSPs.", t: ["CMIP6", "ERA5", "CHIRPS"] },
    { c: "energy", k: "Data driven", h: "Machine learning for water quality", p: "Deep learning with uncertainty quantification for chlorophyll‑a and bloom risk in reservoirs, and neuro fuzzy models tuned by metaheuristics for river salinity.", t: ["Deep learning", "ANFIS", "Metaheuristics"] },
    { c: "water", k: "Nexus", h: "Water, food and energy together", p: "Basin scale assessment of how water allocation, crop production and energy use trade off against each other among many users in one basin.", t: ["WEAP", "Optimisation", "Nexus"] }
  ],

  code: [
    { url: "https://github.com/rouhollahdavarpanah/swatplus_roully", s: "Open source on GitHub", h: "swatplus_roully", p: "My public fork of SWAT+, the river basin model I develop during my PhD." }
  ],

  coauthors: "Co-authors based in Iran, Poland, Denmark, Malaysia, Australia, Saudi Arabia and Georgia.",

  publications: [
    { y: 2026, type: "pre", t: "Improving SWAT+ representation of crop‑hydrologic processes under elevated CO₂ for reliable hydrological projections", a: ["Davarpanah, R.", "Piniewski, M.", "Thorp, K. R.", "Bieger, K."], v: "Preprint, ResearchGate", doi: "10.13140/RG.2.2.28639.83368", tags: ["SWAT+", "CO₂", "crops"] },
    { y: 2025, type: "j", t: "Selecting CMIP6 precipitation models by integrating relative importance metrics, compromise programming index, and Jenks optimized classification", a: ["Ershadfath, F.", "Davarpanah, R.", "Sa'adi, Z.", "Piniewski, M.", "Trolle, D.", "Olesen, J. E."], v: "Science of the Total Environment", vol: "1006", pages: "180935", doi: "10.1016/j.scitotenv.2025.180935", c: 7, oa: true, tags: ["climate", "CMIP6"] },
    { y: 2025, type: "j", t: "Designing advanced feature selection and uncertainty quantification‑based deep learning approach to predict chlorophyll‑a and water bloom risks in dam reservoir", a: ["Seifi, A.", "Riahi‑Madvar, H.", "Davarpanah, R.", "Ali, M.", "Mashat, A.‑W."], v: "Journal of Water Process Engineering", vol: "77", pages: "108341", doi: "10.1016/j.jwpe.2025.108341", c: 10, oa: true, tags: ["machine learning", "water quality"] },
    { y: 2024, type: "j", t: "Evaluation of total dissolved solids in rivers by improved neuro fuzzy approaches using metaheuristic algorithms", a: ["Jannatkhah, M.", "Davarpanah, R.", "Fakouri, B.", "Kisi, O."], v: "Earth Science Informatics", vol: "17", no: "2", pages: "1501–1522", doi: "10.1007/s12145-024-01220-x", c: 4, tags: ["machine learning", "water quality"] },
    { y: 2021, type: "j", t: "Modeling the effects of irrigation management scenarios on winter wheat yield and water use indicators in response to climate variations and water delivery systems", a: ["Davarpanah, R.", "Ahmadi, S. H."], v: "Journal of Hydrology", vol: "598", pages: "126269", doi: "10.1016/j.jhydrol.2021.126269", c: 48, tags: ["irrigation", "wheat", "crops"] }
  ],

  work: [
    { w: "2024 – present", now: true, h: "PhD researcher", o: "Warsaw University of Life Sciences (SGGW), Poland", p: "Elevated CO₂ effects on crop and hydrological processes in SWAT+." },
    { w: "2019 – 2024", h: "Research assistant", o: "Drought Research Center, Shiraz University, Iran", p: "Water–energy–food–ecosystem nexus assessment, CMIP6 impact studies, remote sensing, hydrological simulation and optimisation, ET prediction." },
    { w: "2022 – 2024", h: "Hydrologist and GIS specialist", o: "Arazist Parsian Mehr Consulting Engineers, Shiraz", p: "Hydrological and hydraulic modelling, urban stormwater management, GIS for decision making, technical reports." },
    { w: "2022 – 2024", h: "Sustainability consultant", o: "Kimia Garden Town Cooperative, Shiraz", p: "Water supply and demand management, sustainability planning, stakeholder conflict resolution." },
    { w: "2008 – 2012", h: "Farm management consultant", o: "Shahed Agricultural Store, Shiraz", p: "Irrigation system design and scheduling, water, seed, fertiliser and pesticide management." }
  ],

  education: [
    { w: "2024 – present", now: true, h: "PhD, Environmental Engineering (Hydrology)", o: "Warsaw University of Life Sciences (SGGW)", p: "Supervised by Prof. Mikołaj Piniewski." },
    { w: "2014 – 2018", h: "M.Sc., Water Engineering, Water and Hydraulic Structures", o: "Tarbiat Modares University, Tehran", p: "Thesis on ANN based water productivity modelling in irrigation networks. Full scholarship, ranked 9th nationally." },
    { w: "2010 – 2014", h: "B.Sc., Water Science and Engineering, Irrigation and Drainage", o: "Jahrom University", p: "Full tuition scholarship, top 5% of the national entrance exam." }
  ],

  honors: [
    ["Best research proposal, Water Engineering and Environment autumn school (Iran Ministry of Energy, fully funded)", "2023"],
    ["Elected to the board of directors, Kimia Garden Town", "2022"],
    ["Rank 9 in the national M.Sc. entrance exam, full scholarship", "2014"],
    ["Designed and built the largest sundial in Iran, Jahrom University", "2013"],
    ["Top 5% of the national B.Sc. entrance exam, full scholarship", "2010"]
  ],

  certificates: [
    ["Water Productivity in Practice, IHE Delft", "2023"],
    ["Integrated Drought Management and Early Warning, Cap‑Net", "2023"],
    ["Data Analysis with R Programming, Google", "2023"],
    ["Machine Learning Methods in Python, Iranian Geophysical Society", "2023"],
    ["Sustainable Urban Water Systems, Coursera", "2023"],
    ["SDG 6.5.1 IWRM Action Planning, Cap‑Net", "2022"],
    ["Water Resources Management and Policy, Coursera", "2021"]
  ],

  projects: [
    { k: "Hydrology", c: "water", h: "SWAT under CMIP6, Gharesu basin", p: "Climate and land cover change impacts on the hydrological regime.", t: "SWAT, CMIP6" },
    { k: "Nexus", c: "water", h: "Water allocation in the Karkheh basin", p: "Optimising allocation among competing users under climate change.", t: "WEAP" },
    { k: "Climate", c: "co2", h: "Future climate downscaling", p: "Comparing LARS‑WG and CMhyd for projecting local climate.", t: "LARS‑WG, CMhyd" },
    { k: "Hydrology", c: "water", h: "Endorheic basin water availability", p: "Climate change impact on the Hamoon Jazmourian basin.", t: "IHACRES" },
    { k: "Hydrology", c: "water", h: "Rainfall runoff in the Karkheh", p: "Neural network rainfall runoff simulation for a large Iranian basin.", t: "ANN" },
    { k: "Climate", c: "co2", h: "IDF curves under climate change", p: "Intensity duration frequency curves for the Qom‑roud basin.", t: "Statistics, CMIP" },
    { k: "Hydraulics", c: "energy", h: "Flood vulnerability on the Dez River", p: "Floodplain mapping for the Dez River.", t: "HEC‑RAS, ArcGIS" },
    { k: "Hydraulics", c: "energy", h: "Urban stormwater management", p: "Finding best management practices for city drainage.", t: "SWMM" },
    { k: "Crops", c: "food", h: "Crop mapping in South Karkheh", p: "Machine learning crop type maps from satellite images.", t: "R, GEE" },
    { k: "Crops", c: "food", h: "Water productivity in irrigation networks", p: "M.Sc. thesis linking ANN with hydrodynamic canal models.", t: "ANN, hydrodynamics" }
  ],

  skills: [
    ["Models", "SWAT+ (source level, Fortran), SWAT, AquaCrop, WEAP, HEC‑RAS, HEC‑HMS, SWMM, IHACRES, MODFLOW, LARS‑WG, CMhyd"],
    ["Code and data", "Python, R, Fortran (Intel ifx), MATLAB, Git, LaTeX, machine learning and deep learning for hydrology"],
    ["Spatial", "ArcGIS, QGIS, Google Earth Engine, remote sensing for crops and ET, ERA5 and CHIRPS, CMIP6 data handling"]
  ],

  /* Optional sections. They appear on the site as soon as they contain items.
     updates:  { d: "Nov 2025", t: "Text of the news item", url: "https://..." }
     talks:    { d: "2026", t: "Title of the talk", o: "Conference, City" }
     teaching: { d: "2026", t: "Course name", o: "Role, University" } */
  updates: [],
  talks: [],
  teaching: [],

  contact: [
    { l: "Email", v: "davarpanah.rouhollah@gmail.com", url: "mailto:davarpanah.rouhollah@gmail.com" },
    { l: "LinkedIn", v: "rouhollah-davarpanah", url: "https://linkedin.com/in/rouhollah-davarpanah" },
    { l: "ResearchGate", v: "Rouhollah-Davarpanah-2", url: "https://www.researchgate.net/profile/Rouhollah-Davarpanah-2" },
    { l: "GitHub", v: "rouhollahdavarpanah", url: "https://github.com/rouhollahdavarpanah" },
    { l: "ORCID", v: "0000-0001-7932-3141", url: "https://orcid.org/0000-0001-7932-3141" },
    { l: "Telegram", v: "@Sorush_Davar", url: "https://t.me/Sorush_Davar" },
    { l: "Address", v: "Dept. of Hydrology, Meteorology and Water Management, SGGW, Nowoursynowska 166, 02‑787 Warsaw, Poland", wide: true }
  ]
};
