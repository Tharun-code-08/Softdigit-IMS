import { forwardRef, type SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number | string; strokeWidth?: number; absoluteStrokeWidth?: boolean };
export type LucideIcon = ReturnType<typeof makeIcon>;
const paths: Record<string, string> = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  /** Nine dots: the app launcher (switch between apps). */
  apps: 'M4.5 3.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M12 3.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M19.5 3.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M4.5 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M12 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M19.5 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M4.5 18.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M12 18.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M19.5 18.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z',
  box: 'M3 7l9-4 9 4v10l-9 4-9-4z M3 7l9 4 9-4 M12 11v10 M7 5l10 4',
  chart: 'M4 3v17h17 M8 15v-4 M13 15V7 M18 15v-7',
  file: 'M14 3H5v18h14V8z M14 3v5h5 M8 12h8 M8 16h6',
  people: 'M15 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M17 4a3 3 0 0 1 0 6 M18 14a4 4 0 0 1 3 4v3',
  building: 'M4 21V5h11v16 M15 11h5v10 M2 21h20 M8 9h3 M8 13h3 M8 17h3',
  arrow: 'M4 12h16 M14 6l6 6-6 6',
  check: 'M5 12l4 4L19 6',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M12 7v5l4 2',
  search: 'M10 3a7 7 0 1 0 0 14 7 7 0 0 0 0-14 M15 15l6 6',
  bell: 'M5 17h14l-2-3V9A5 5 0 0 0 7 9v5z M10 21h4 M12 2v2',
  settings: 'M9 3h6l1 3 3 1 2 5-2 5-3 1-1 3H9l-1-3-3-1-2-5 2-5 3-1z M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
  warning: 'M12 3L2 21h20z M12 9v5 M12 17v1',
  help: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18 M9.5 9a2.5 2.5 0 1 1 4 2c-1 .6-1.5 1-1.5 2 M12 16.5v.1',
  mail: 'M3 5h18v14H3z M3 5l9 8 9-8',
  plus: 'M12 5v14 M5 12h14',
  idea: 'M8 16c0-2-3-3-3-7a7 7 0 0 1 14 0c0 4-3 5-3 7z M8 19h8 M10 22h4',
  close: 'M6 6l12 12 M18 6L6 18',
  chevron: 'M9 5l7 7-7 7',
  money: 'M12 2v20 M17 6H9a4 4 0 0 0 0 8h6a4 4 0 0 1 0 8H6',
  cart: 'M2 3h3l3 13h11l3-9H6 M9 20h1 M18 20h1',
  calendar: 'M3 5h18v16H3z M7 2v6 M17 2v6 M3 10h18 M7 14h3 M14 14h3',
  menu: 'M4 6h16 M4 12h16 M4 18h16',
  refresh: 'M20 10a8 8 0 1 0-1 8 M20 3v7h-7',
  trash: 'M3 6h18 M8 6V3h8v3 M5 6l1 15h12l1-15 M10 10v7 M14 10v7',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  edit: 'M4 16L16 4l4 4L8 20H4z M13 7l4 4',
  lock: 'M5 10h14v11H5z M8 10V6a4 4 0 0 1 8 0v4 M12 14v3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  eyeOff: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12 M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M3 3l18 18',
  sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M12 2v2 M12 20v2 M4.9 4.9l1.4 1.4 M17.7 17.7l1.4 1.4 M2 12h2 M20 12h2 M4.9 19.1l1.4-1.4 M17.7 6.3l1.4-1.4',
  moon: 'M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z',
  monitor: 'M3 4h18v12H3z M8 20h8 M12 16v4',
  minus: 'M5 12h14',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2 M12 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2 M19 11a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  upload: 'M12 15V3 M7 8l5-5 5 5 M4 16v5h16v-5',
  logout: 'M9 21H4V3h5 M16 17l5-5-5-5 M21 12H9',
  copy: 'M9 9h11v11H9z M5 15H4V4h11v1',
  printer: 'M6 9V3h12v6 M6 18H4v-7h16v7h-2 M6 14h12v7H6z',
  phone: 'M5 3h4l2 5-2.5 1.5a11 11 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z',
  smartphone: 'M7 2h10v20H7z M11 18h2',
  pin: 'M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z M12 6.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  circle: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18',
  play: 'M7 4l13 8-13 8z',
  star: 'M12 3l2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3 6.4 20.2l1.1-6.2L3 9.6l6.2-.9z',
  sparkle: 'M11 3l1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8z M18.5 14l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z',
  square: 'M4 4h16v16H4z',
  checkSquare: 'M4 4h16v16H4z M8 12l3 3 5-6',
  pushpin: 'M9 3h6 M10 3v5l-3 3v2h10v-2l-3-3V3 M12 13v8',
  pushpinOff: 'M9 3h6 M10 3v5l-3 3v2h10v-2l-3-3V3 M12 13v8 M4 4l16 16',
  tag: 'M3 3h8l10 10-8 8L3 11z M7.5 6.5a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  paperclip: 'M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.4 8.4a1.6 1.6 0 0 1-2.3-2.3l7.6-7.6',
  maximize: 'M15 3h6v6 M21 3l-7 7 M9 21H3v-6 M3 21l7-7',
  minimize: 'M4 14h6v6 M10 14l-7 7 M20 10h-6V4 M14 10l7-7',
  stop: 'M7 6h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z',
  panelLeft: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M9 4v16',
  squarePen: 'M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6 M18.4 2.6a2 2 0 0 1 2.9 2.9L12.5 14.3 9 15l.7-3.5z',
  history: 'M3 12a9 9 0 1 0 2.6-6.4 M3 4v4.5h4.5 M12 7.5V12l3 2',
  arrowUp: 'M12 19V5 M6 11l6-6 6 6',
  thumbUp: 'M7 10v11 M15 5.9L14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8a2 2 0 0 1-1.9 1.4H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3.1 3.1 0 0 1 3 3.9z',
  network: 'M12 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M5 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M19 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6 M12 9v3 M12 12l-5 3 M12 12l5 3',
  /** An ID card with a person and detail lines: the staff/employee master. */
  idcard: 'M4 4h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z M10 10.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0z M4.8 16.5c.6-1.5 1.8-2.5 3.2-2.5s2.6 1 3.2 2.5 M14.5 9h4.5 M14.5 12.5h4.5 M14.5 16h3',
  /** A person and a plus: an enquiry that may become a customer. */
  leads: 'M15 21v-3a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v3 M9 3a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M18 8v6 M15 11h6',
  /** A calculator's keypad: the payroll runs and payslips. */
  calculator: 'M7 2.5h10a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2z M8.5 6.5h7 M8.5 11h.01 M12 11h.01 M15.5 11h.01 M8.5 14.5h.01 M12 14.5h.01 M15.5 14.5h.01 M8.5 18h.01 M12 18h.01 M15.5 18h.01',
  /** Six dots in two columns: the drag-to-reorder handle. */
  grip: 'M9 4.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M15 4.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M9 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M15 10.9a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M9 17.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z M15 17.4a1.1 1.1 0 1 0 0 2.2a1.1 1.1 0 1 0 0-2.2z',
};
function makeIcon(name: string, glyph = 'file', rotation = 0) {
  const Icon = forwardRef<SVGSVGElement, IconProps>(({ size = 20, strokeWidth = 1.7, absoluteStrokeWidth: _absolute, ...props }, ref) => (
    <svg ref={ref} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>
      <path d={paths[glyph]} transform={rotation ? `rotate(${rotation} 12 12)` : undefined} />
    </svg>
  ));
  Icon.displayName = name;
  return Icon;
}
export const AppLauncher=makeIcon('Apps','apps');
export const LayoutDashboard=makeIcon('Dashboard','grid'), Shapes=makeIcon('Shapes','grid'), Square=makeIcon('Square','square'), QrCode=makeIcon('QrCode','grid');
export const Lightbulb=makeIcon('Idea','idea');
export const Tags=makeIcon('Price tags','tag');
/** A person with a plus: somebody who asked, and may become a customer. */
export const Leads=makeIcon('Leads','leads');
export const Network=makeIcon('Customer groups','network');
export const Package=makeIcon('Package','box'), Boxes=makeIcon('Boxes','box'), PackageOpen=makeIcon('Open package','box'), PackageCheck=makeIcon('Checked package','box'), PackagePlus=makeIcon('Add package','box'), PackageSearch=makeIcon('Find package','box'), Warehouse=makeIcon('Warehouse','building');
export const BarChart3=makeIcon('Analytics','chart'), Activity=makeIcon('Activity','chart'), TrendingUp=makeIcon('Trend up','chart'), TrendingDown=makeIcon('Trend down','chart');
export const IdCard=makeIcon('IdCard','idcard'), Calculator=makeIcon('Calculator','calculator'), Users=makeIcon('Users','people'), User=makeIcon('User','people'), UserCircle=makeIcon('UserCircle','people'), UserCog=makeIcon('UserCog','people'), Handshake=makeIcon('Partners','people');
export const Building2=makeIcon('Company','building'), Factory=makeIcon('Plant','building'), Store=makeIcon('Store','building'), Monitor=makeIcon('Monitor','monitor');
export const ArrowRight=makeIcon('Right','arrow'), ArrowLeft=makeIcon('Left','arrow',180), ArrowUpRight=makeIcon('Open','arrow',-45), ArrowUpFromLine=makeIcon('Outbound','arrow',-90), ArrowDownToLine=makeIcon('Inbound','download'), ArrowDown=makeIcon('Down','arrow',90), ArrowRightFromLine=makeIcon('Exit','arrow'), ArrowLeftRight=makeIcon('Transfer','arrow'), ArrowRightLeft=makeIcon('Movement','arrow'), ExternalLink=makeIcon('External','arrow',-45), LogOut=makeIcon('Sign out','logout');
export const Check=makeIcon('Check','check'), CheckCircle2=makeIcon('Complete','check'), CheckSquare=makeIcon('Checked','checkSquare'), BadgeCheck=makeIcon('Verified','check'), ShieldCheck=makeIcon('Secure','check');
export const Clock=makeIcon('Clock','clock'), Clock3=makeIcon('Time','clock'), CalendarClock=makeIcon('Calendar','calendar'), Calendar=makeIcon('Calendar','calendar');
export const Search=makeIcon('Search','search'), Compass=makeIcon('Navigate','search'), Bell=makeIcon('Notifications','bell'), Settings=makeIcon('Settings','settings'), SlidersHorizontal=makeIcon('Filters','settings'), ListFilter=makeIcon('Filter','menu');
export const AlertTriangle=makeIcon('Warning','warning'), AlertCircle=makeIcon('Alert','warning'), ShieldAlert=makeIcon('Security alert','warning'), HelpCircle=makeIcon('Help','help');
export const Mail=makeIcon('Mail','mail'), MessageCircle=makeIcon('Message','mail'), MessageSquare=makeIcon('Comment','mail'), Send=makeIcon('Send','arrow',-45);
export const Plus=makeIcon('Add','plus'), Minus=makeIcon('Remove','minus'), X=makeIcon('Close','close'), XCircle=makeIcon('Cancel','close'), Ban=makeIcon('Blocked','close');
export const ChevronRight=makeIcon('Expand','chevron'), ChevronLeft=makeIcon('Back','chevron',180), ChevronDown=makeIcon('Down','chevron',90), ChevronUp=makeIcon('Up','chevron',-90), ChevronsLeft=makeIcon('Collapse','chevron',180), ChevronsRight=makeIcon('Expand','chevron');
export const DollarSign=makeIcon('Value','money'), IndianRupee=makeIcon('Amount','money'), Banknote=makeIcon('Payment','money'), HandCoins=makeIcon('Supplier payment','money'), Wallet=makeIcon('Wallet','money'), CreditCard=makeIcon('Billing','money');
export const Menu=makeIcon('Menu','menu'), RefreshCw=makeIcon('Refresh','refresh'), Repeat2=makeIcon('Repeat','refresh'), Loader2=makeIcon('Loading','refresh'), Trash2=makeIcon('Delete','trash'), Download=makeIcon('Download','download'), Upload=makeIcon('Upload','upload'), HardDriveDownload=makeIcon('Backup','download'), Cloud=makeIcon('Cloud','download');
export const GripVertical=makeIcon('Drag','grip');
export const Edit=makeIcon('Edit','edit'), Pencil=makeIcon('Pencil','edit'), Paintbrush=makeIcon('Appearance','edit'), Lock=makeIcon('Lock','lock'), LockKeyhole=makeIcon('Lock','lock'), KeyRound=makeIcon('Key','lock'), Shield=makeIcon('Shield','lock'), Eye=makeIcon('Show','eye'), EyeOff=makeIcon('Hide','eyeOff');
export const FileText=makeIcon('Document'), FileCheck=makeIcon('Approved document'), FileCheck2=makeIcon('Verified document'), FileDown=makeIcon('Export'), FileSpreadsheet=makeIcon('Spreadsheet'), FileSignature=makeIcon('Contract'), FileSearch=makeIcon('Find document'), ScrollText=makeIcon('Quote'), ClipboardList=makeIcon('Orders'), ClipboardCheck=makeIcon('Approved order'), Receipt=makeIcon('Receipt'), ReceiptText=makeIcon('Invoice'), Copy=makeIcon('Copy','copy'), Save=makeIcon('Save'), Printer=makeIcon('Print','printer');
export const ShoppingCart=makeIcon('Sales','cart'), Truck=makeIcon('Delivery','cart'), Route=makeIcon('Route','arrow'), GitBranch=makeIcon('Workflow','arrow'), Link2=makeIcon('Link','arrow'), CornerDownLeft=makeIcon('Return','arrow',180);
export const Barcode=makeIcon('Barcode','grid'), ScanBarcode=makeIcon('Scan barcode','grid'), ScanLine=makeIcon('Scan','grid'), ImageIcon=makeIcon('Image','grid'), ImagePlus=makeIcon('Add image','grid'), Maximize2=makeIcon('Fullscreen','maximize'), Minimize2=makeIcon('Exit fullscreen','minimize'), DatabaseBackup=makeIcon('Database','building');
export const Star=makeIcon('Star','star'), Award=makeIcon('Award','star'), Trophy=makeIcon('Achievement','check'), Crown=makeIcon('Plan','check'), Sparkles=makeIcon('Assistant','sparkle'), Zap=makeIcon('Action','chart'), Bot=makeIcon('Assistant','grid'), Brain=makeIcon('Intelligence','chart');
export const Circle=makeIcon('Circle','circle'), Cookie=makeIcon('Cookies','settings'), Command=makeIcon('Command','grid'), Keyboard=makeIcon('Keyboard','grid'), Moon=makeIcon('Dark mode','moon'), Sun=makeIcon('Light mode','sun'), Smartphone=makeIcon('Mobile','smartphone'), Phone=makeIcon('Phone','phone'), MapPin=makeIcon('Location','pin'), MoreHorizontal=makeIcon('More','more'), Paperclip=makeIcon('Attachment','paperclip'), Pin=makeIcon('Pin','pushpin'), PinOff=makeIcon('Unpin','pushpinOff'), Play=makeIcon('Play','play'), PlayCircle=makeIcon('Run','play'), ToggleLeft=makeIcon('Toggle','settings');
export const StopSquare=makeIcon('Stop','stop'), PanelLeft=makeIcon('Sidebar','panelLeft'), SquarePen=makeIcon('New','squarePen'), History=makeIcon('History','history'), ArrowUp=makeIcon('Up','arrowUp'), ThumbsUp=makeIcon('Helpful','thumbUp'), ThumbsDown=makeIcon('Not helpful','thumbUp',180);
