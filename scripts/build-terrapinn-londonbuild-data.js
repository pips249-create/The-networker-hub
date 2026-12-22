#!/usr/bin/env node
/**
 * Builds scripts/data/terrapinn-londonbuild-events.json (UK Terrapinn shows + London Build 2027).
 *   node scripts/build-terrapinn-londonbuild-data.js
 */
const fs = require('fs');
const path = require('path');

const TERRAPINN = '8cf969f3-a364-4772-990e-ec09849fdb33';
const LONDON_BUILD = '2acce368-f1fd-4022-a48f-5826668a44f5';

const VENUES = {
  excel: { venue: 'ExCeL London', addressLine1: 'Royal Victoria Dock, 1 Western Gateway', city: 'London', postcode: 'E16 1XL' },
  nec: { venue: 'NEC Birmingham', addressLine1: 'North Avenue, Marston Green', city: 'Birmingham', postcode: 'B40 1NT' },
  bdc: { venue: 'Business Design Centre', addressLine1: '52 Upper Street, Islington', city: 'London', postcode: 'N1 0QH' },
  gcr: { venue: 'Grand Connaught Rooms', addressLine1: '61-65 Great Queen Street', city: 'London', postcode: 'WC2B 5DA' },
};

const tp = (slug) => 'https://www.terrapinn.com/' + slug;
const tpImg = (slug) => tp(slug) + '/img/sq_logo.gif';

const RAW = [
  {
    org: LONDON_BUILD, orgName: 'London Build Expo',
    title: 'London Build 2027', v: 'excel',
    date: '2027-11-24T09:30:00Z', endDate: '2027-11-25T16:30:00Z',
    type: 'Exhibition', price: 'Free',
    url: 'https://www.londonbuildexpo.com/register-your-interest',
    img: 'https://cdn.asp.events/CLIENT_Oliver_K_15A4C8AE_5056_B739_54CFDE58102DEF33/sites/london-build-2026/media/London-Build-logo.png/fit-in/1200x630/filters:no_upscale()',
    tags: ['Construction', 'Property'],
    desc: "London Build is the UK's largest show for construction, design, building services and sustainability, co-located with elementalLONDON and moving to ExCeL London for 2027.\n\nOver two days you can meet senior decision-makers from contractors, architects, engineers, housebuilders, developers, councils and government bodies. Expect CPD conference and workshop stages, Meet the Buyer sessions, hundreds of exhibitors and some of the biggest networking parties in the construction calendar.\n\nOpening times: Wednesday 24 November 9.30am to 5.30pm, Thursday 25 November 9.30am to 4.30pm. Free to attend for industry professionals; register your interest to be first in line for tickets.",
  },
  {
    title: 'NoVacancy London 2027', slug: 'exhibition/novacancy-london', v: 'excel',
    date: '2027-02-24T09:00:00Z', endDate: '2027-02-25T17:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Hospitality & Food'],
    desc: "NoVacancy London is the UK's largest event for hotel and accommodation professionals, covering technology, commerce, design and guest experience.\n\nHoteliers, owners, operators and suppliers come together at ExCeL London for two days of exhibitors, expert talks and networking across the hospitality sector. Free trade tickets are available for industry professionals.",
  },
  {
    title: 'Advanced Therapies UK 2027', slug: 'congress/advanced-therapies', v: 'excel',
    date: '2027-03-09T09:00:00Z', endDate: '2027-03-10T17:00:00Z', type: 'Conference', price: 'Get tickets',
    tags: ['Tech'],
    desc: "Advanced Therapies is Europe's largest commercial cell and gene therapy conference and exhibition, held at ExCeL London.\n\nLeaders from biotech, pharma, investment and manufacturing meet to discuss commercialisation, manufacturing, market access and the next wave of cell and gene therapies, with a busy exhibition floor and structured networking throughout both days.",
  },
  {
    title: 'Solar & Storage Live London 2027', slug: 'exhibition/solar-storage-live-london', v: 'excel',
    date: '2027-04-14T08:00:00Z', endDate: '2027-04-15T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction', 'Tech'],
    desc: "Solar & Storage Live London brings the UK's solar and energy storage industry to ExCeL London for two days, co-located with Climatech London.\n\nInstallers, developers, housebuilders, property owners and energy managers can see the latest panels, batteries and smart energy systems, hear expert talks and network with suppliers. Free tickets for industry professionals.",
  },
  {
    title: 'Climatech London 2027', slug: 'exhibition/climatech-london', v: 'excel',
    date: '2027-04-14T08:00:00Z', endDate: '2027-04-15T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction'],
    desc: "Climatech London is the exhibition for HVAC, heating, cooling and ventilation innovation, co-located with Solar & Storage Live London at ExCeL.\n\nBuilding services engineers, contractors, installers, consultants and facilities managers can explore heat pumps, low-carbon heating, ventilation and controls, attend free talks and meet suppliers. Free tickets for industry professionals.",
  },
  {
    title: 'London Lab Live 2027', slug: 'exhibition/london-lab-live', v: 'excel',
    date: '2027-05-05T08:00:00Z', endDate: '2027-05-06T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Tech'],
    desc: "London Lab Live is the UK event for laboratory technologies across pharma, biotech, energy, food and academic research, co-located with MedLab Live at ExCeL London.\n\nLab managers, scientists and procurement teams can see the latest equipment, automation and informatics, join CPD sessions and network with suppliers and peers. Free passes for industry professionals.",
  },
  {
    title: 'MedLab Live London 2027', slug: 'exhibition/medlab-live', v: 'excel',
    date: '2027-05-05T08:00:00Z', endDate: '2027-05-06T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Tech'],
    desc: "MedLab Live is the UK's leading clinical laboratory innovation event, co-located with London Lab Live at ExCeL London.\n\nPathology and clinical lab professionals, NHS and private healthcare leaders and suppliers meet to explore diagnostics, automation and digital pathology, with CPD-accredited talks and an exhibition floor. Free tickets for healthcare and lab professionals.",
  },
  {
    title: 'UK Rail 2027', slug: 'exhibition/uk-rail', v: 'nec',
    date: '2027-05-12T08:00:00Z', endDate: '2027-05-13T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction', 'Tech'],
    desc: "UK Rail brings together train operators, Network Rail, OEMs, contractors and suppliers at the NEC Birmingham to explore technology, strategy and innovation across the rail sector.\n\nTopics run from infrastructure and rolling stock to AI, decarbonisation and passenger experience, with conference sessions, an exhibition floor and plenty of networking. Free to attend for industry professionals.",
  },
  {
    title: 'Submarine Networks EMEA 2027', slug: 'conference/submarine-networks-world-europe', v: 'bdc',
    date: '2027-06-15T08:00:00Z', endDate: '2027-06-16T16:00:00Z', type: 'Conference', price: 'Get tickets',
    tags: ['Tech'],
    desc: "Submarine Networks EMEA is the leading business networking event for the submarine cable industry across Europe, the Middle East and Africa, held at the Business Design Centre in Islington.\n\nCable owners, operators, hyperscalers, investors and suppliers meet to discuss new systems, security, financing and repair, with two days of talks and dedicated networking time.",
  },
  {
    title: 'Solar & Storage Live UK 2027', slug: 'exhibition/solar-storage-live', v: 'nec',
    date: '2027-09-21T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction', 'Tech'],
    desc: "Solar & Storage Live UK is the country's largest solar and energy storage exhibition, running for three days at the NEC Birmingham alongside EVCharge Live UK and Grid Live UK.\n\nInstallers, developers, landowners, housebuilders and energy buyers can see the latest technology, attend free conference sessions and meet hundreds of suppliers. Free tickets for industry professionals.",
  },
  {
    title: 'EVCharge Live UK 2027', slug: 'exhibition/ev-charge-live', v: 'nec',
    date: '2027-09-21T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Tech'],
    desc: "EVCharge Live UK is the exhibition for electric vehicle charging infrastructure, investment and installation, co-located with Solar & Storage Live UK at the NEC Birmingham.\n\nFleet managers, councils, landlords, installers and charge point operators can compare hardware and software, hear expert talks and network with suppliers. Free tickets for industry professionals.",
  },
  {
    title: 'Grid Live UK 2027', slug: 'exhibition/grid-live', v: 'nec',
    date: '2027-09-21T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction', 'Tech'],
    desc: "Grid Live UK unites network operators, utilities, developers and vendors working to finance, build and modernise Britain's energy transmission and distribution grid.\n\nCo-located with Solar & Storage Live UK at the NEC Birmingham, it features conference sessions on grid connections, flexibility and investment alongside an exhibition floor. Free tickets for industry professionals.",
  },
  {
    title: 'Connected Britain 2027', slug: 'conference/connected-britain', v: 'excel',
    date: '2027-09-22T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Conference', price: 'Get tickets',
    tags: ['Tech'],
    desc: "Connected Britain is the UK's leading digital economy event, bringing together telecoms operators, altnets, government, investors and technology vendors at ExCeL London.\n\nTwo days of keynotes, panels and exhibition cover full fibre, 5G, data centres and the infrastructure behind UK connectivity, with a free ticket programme for qualifying operators and public sector attendees.",
  },
  {
    title: 'Intelligent Britain 2027', slug: 'conference/intelligent-britain', v: 'excel',
    date: '2027-09-22T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Conference', price: 'Get tickets',
    tags: ['Tech'],
    desc: "Intelligent Britain is the UK's AI infrastructure event, co-located with Connected Britain at ExCeL London.\n\nIt focuses on sovereign cloud, data centres, high-density compute and the power needed to run AI at scale, bringing together operators, investors, developers and policymakers for talks and networking.",
  },
  {
    title: 'SatelliteLIVE 2027', slug: 'conference/satellite-live', v: 'excel',
    date: '2027-09-22T08:00:00Z', endDate: '2027-09-23T16:00:00Z', type: 'Conference', price: 'Get tickets',
    tags: ['Tech', 'Aviation & Aerospace'],
    desc: "SatelliteLIVE is the European event for satellite and telecoms convergence, covering direct-to-device, 3GPP non-terrestrial networks and LEO constellations. It runs alongside Connected Britain at ExCeL London.\n\nSatellite operators, mobile networks, manufacturers and investors meet for two days of talks, demos and networking.",
  },
  {
    title: 'Highways UK 2027', slug: 'exhibition/highways-uk', v: 'nec',
    date: '2027-10-26T09:00:00Z', endDate: '2027-10-27T17:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction'],
    desc: "Highways UK is the UK's largest roads infrastructure trade event, held at the NEC Birmingham and co-located with Asphalt World UK.\n\nNational Highways, local authorities, contractors, consultants and suppliers meet to discuss road investment, maintenance, safety, decarbonisation and digital roads, with conference sessions and a large exhibition. Free to attend for industry professionals.",
  },
  {
    title: 'Asphalt World UK 2027', slug: 'exhibition/asphalt-world-uk', v: 'nec',
    date: '2027-10-26T09:00:00Z', endDate: '2027-10-27T17:00:00Z', type: 'Exhibition', price: 'Free',
    tags: ['Construction'],
    desc: "Asphalt World UK is the dedicated exhibition and conference for asphalt, surfacing and road materials, co-located with Highways UK at the NEC Birmingham.\n\nSurfacing contractors, highway engineers, local authorities and materials suppliers can see new products and plant, hear about low-carbon materials and network across the roads sector. Free to attend.",
  },
  {
    title: 'World Communication Awards 2027', slug: 'awards/world-communication-awards', v: 'gcr',
    date: '2027-11-17T18:30:00Z', endDate: '2027-11-17T23:00:00Z', type: 'Awards', price: 'Enquire for price',
    tags: ['Tech'],
    desc: "The World Communication Awards recognise the companies and individuals behind the innovations, achievements and new services shaping the global telecoms industry.\n\nThe black-tie ceremony at the Grand Connaught Rooms in Covent Garden brings together operators, vendors and industry leaders for a drinks reception, dinner and awards presentation.",
  },
];

const out = RAW.map((r) => {
  const v = VENUES[r.v];
  return {
    organiserId: r.org || TERRAPINN,
    organiserName: r.orgName || 'Terrapinn',
    title: r.title,
    titleMatch: r.title.slice(0, 30),
    date: r.date,
    endDate: r.endDate,
    ...v,
    locationLabel: [v.venue, v.addressLine1, v.city, v.postcode].join(', '),
    eventType: r.type,
    eventFormat: 'In person',
    priceLabel: r.price,
    bookingUrl: r.url || tp(r.slug),
    imageUrl: r.img || tpImg(r.slug),
    industries: r.tags,
    description: r.desc,
  };
});

fs.writeFileSync(path.join(__dirname, 'data', 'terrapinn-londonbuild-events.json'), JSON.stringify(out, null, 2) + '\n');
console.log('Wrote', out.length);
