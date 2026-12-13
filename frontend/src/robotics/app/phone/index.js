// The virtual phone of the Robotics Lab (WIRELESS.md "The phone (R-phone)").
//   <Phone />                — the phone for the lab's controller (robo from ../hooks.js), with its device frame
//   <Phone frame={false} />  — screen only, for a full-screen sheet on small screens
// Settings are saved in the project (project.phone) through robo.setPhoneConfig. What the phone remembers (known
// Wi‑Fi networks, paired Bluetooth devices: project.phone.settings) is kept saved from the moment this module loads,
// whether the phone is shown or not.
export { Phone } from './Phone.jsx';
