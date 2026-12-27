import { useQuery } from '@tanstack/react-query'
import { ReactQueryDevtools } from '@tanstack/react-query-devtools'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { ErrorBoundary } from 'react-error-boundary'
import { createHashRouter, Navigate, Outlet, RouterProvider, useLocation } from 'react-router'
import { BottomNav } from '@/components/BottomNav.tsx'
import InstallPrompt from '@/components/InstallPrompt.tsx'
import { useToast } from '@/hooks/use-toast.ts'
import { useAuthSSO, userQuery } from '@/services/auth/useAuth'
import ErrorAlert from './components/ErrorAlert.tsx'
import { Header } from './components/Header.tsx'
import { Spinner } from './components/Spinner.tsx'
import { Toaster } from './components/ui/toaster.tsx'
import { DialogContext } from './context/DialogContext.ts'
import { SelectCardContext, type SelectCardRequest } from './context/SelectCardContext.ts'
import { accountQuery, useUpdateLastActive } from './services/account/useAccount.ts'

// Lazy import for chunking
const CollectionFingerprint = lazy(() => import('./pages/overview/CollectionFingerprint.tsx'))
const TradeNetwork = lazy(() => import('./pages/trade/TradeNetwork.tsx'))
const Overview = lazy(() => import('./pages/overview/Overview.tsx'))
const Collection = lazy(() => import('./pages/collection/Collection.tsx'))
const Missions = lazy(() => import('./pages/collection/Missions.tsx'))
const Decks = lazy(() => import('./pages/decks/Decks.tsx'))
const DeckView = lazy(() => import('./pages/decks/DeckView.tsx'))
const DeckBuilder = lazy(() => import('./pages/decks/DeckBuilder.tsx'))
// Personal fork: own trade page (settings + Discord list), pack value and rankings pages
const PersonalTrade = lazy(() => import('./pages/trade/PersonalTrade.tsx'))
const TradeCheck = lazy(() => import('./pages/trade/TradeCheck.tsx'))
const PackValue = lazy(() => import('./pages/packs/PackValue.tsx'))
const Rankings = lazy(() => import('./pages/rankings/Rankings.tsx'))
const AltHelper = lazy(() => import('./pages/alt/AltHelper.tsx'))
const Luck = lazy(() => import('./pages/luck/Luck.tsx'))
const Gaps = lazy(() => import('./pages/gaps/Gaps.tsx'))
const Pokedex = lazy(() => import('./pages/pokedex/Pokedex.tsx'))
const SpeciesDetail = lazy(() => import('./pages/pokedex/SpeciesDetail.tsx'))
const Scan = lazy(() => import('./pages/scan/Scan.tsx'))
const EditProfile = lazy(() => import('./components/EditProfile.tsx'))
const CardDetail = lazy(() => import('./pages/collection/CardDetail.tsx'))
const SelectCardDialog = lazy(() => import('./components/SelectCard.tsx').then((m) => ({ default: m.SelectCardDialog })))
const FriendIdQrCodeDialog = lazy(() => import('./components/FriendIdQrCode.tsx'))
const Import = lazy(() => import('./pages/import/Import.tsx'))
const Changelog = lazy(() => import('./pages/changelog/Changelog.tsx'))

function Analytics() {
  const location = useLocation()
  useEffect(() => {
    // @ts-expect-error
    window.umami?.track((props) => ({ ...props, url: location.pathname }))
  }, [location])
  return null
}

function App() {
  const { toast } = useToast()
  const authSSOQuery = useAuthSSO()

  const { data: user } = useQuery(userQuery)
  const { data: account } = useQuery(accountQuery(user?.user.email))
  const updateLastActiveMutation = useUpdateLastActive()
  const lastLoggedInAs = useRef<string | null>(null)

  const [isLoginDialogOpen, setIsLoginDialogOpen] = useState(false)
  const [isProfileDialogOpen, setIsProfileDialogOpen] = useState(false)
  const [selectedCardId, setSelectedCardId] = useState<number | undefined>(undefined)
  const [friendIdQrCode, setFriendIdQrCode] = useState<string | undefined>(undefined)
  const [selectCardRequest, setSelectedCardRequest] = useState<SelectCardRequest | undefined>(undefined)

  // Check for SSO parameters
  useEffect(() => {
    if (user) {
      const params = new URLSearchParams(window.location.search)
      const sso = params.get('sso')
      const sig = params.get('sig')
      if (sso && sig) {
        toast({ title: 'Logging in', description: 'Please wait...', variant: 'default' })

        console.log('invoke sso')
        authSSOQuery.mutate({ user, sso, sig })
      }
    }
  }, [user])

  useEffect(() => {
    if (!account) {
      lastLoggedInAs.current = null
      return
    }
    if (lastLoggedInAs.current === account.email) {
      return
    }
    lastLoggedInAs.current = account.email
    updateLastActiveMutation.mutate(
      { email: account.email, now: new Date() },
      {
        onError: (error) => console.error('Failed registering login\n', error),
      },
    )
  }, [account])

  const router = createHashRouter([
    {
      element: (
        <>
          <Analytics />
          <Header />
          <ErrorBoundary FallbackComponent={ErrorAlert}>
            <Suspense fallback={<Spinner size="lg" overlay />}>
              <Outlet />
            </Suspense>
          </ErrorBoundary>
          <BottomNav />
          {/* Own boundaries so these always-mounted dialogs load in the background instead of suspending the whole app */}
          <ErrorBoundary fallback={null} onError={() => toast({ variant: 'destructive', description: 'Failed opening card details.' })}>
            <Suspense fallback={null}>
              <CardDetail />
            </Suspense>
          </ErrorBoundary>
          {friendIdQrCode && (
            <Suspense fallback={null}>
              <FriendIdQrCodeDialog friendId={friendIdQrCode} onOpenChange={(open) => open || setFriendIdQrCode(undefined)} />
            </Suspense>
          )}
          {selectCardRequest && (
            <Suspense fallback={null}>
              <SelectCardDialog request={selectCardRequest} onClose={() => setSelectedCardRequest(undefined)} />
            </Suspense>
          )}
          <Suspense fallback={null}>
            <EditProfile />
          </Suspense>
        </>
      ),
      errorElement: <ErrorAlert />,
      children: [
        { path: '/', element: <Overview /> },
        { path: '/fingerprint', element: <CollectionFingerprint /> },
        { path: '/missions', element: <Missions /> },
        { path: '/collection/missions', element: <Navigate to="/missions" replace /> },
        { path: '/collection/:friendId?', element: <Collection /> },
        { path: '/collection/:friendId/trade', element: <Navigate to="/trade" replace /> }, // old friend-trading path; personal fork has no friend trading
        { path: '/decks', element: <Decks /> },
        { path: '/decks/edit/:id?', element: <DeckBuilder /> },
        { path: '/decks/:id', element: <DeckView /> },
        { path: '/scan', element: <Scan /> },
        { path: '/trade/check', element: <TradeCheck /> },
        { path: '/trade/network', element: <TradeNetwork /> },
        { path: '/trade/*', element: <PersonalTrade /> },
        { path: '/packs', element: <PackValue /> },
        { path: '/rankings', element: <Rankings /> },
        { path: '/alt', element: <AltHelper /> },
        { path: '/gaps', element: <Gaps /> },
        { path: '/luck', element: <Luck /> },
        { path: '/pokedex', element: <Pokedex /> },
        { path: '/pokedex/:nr', element: <SpeciesDetail /> },
        { path: '/import', element: <Import /> },
        { path: '/changelog', element: <Changelog /> },
      ],
    },
  ])

  const dialogContextValue = {
    isLoginDialogOpen,
    setIsLoginDialogOpen,
    isProfileDialogOpen,
    setIsProfileDialogOpen,
    selectedCardId,
    setSelectedCardId,
    setFriendIdQrCode,
  }

  const selectCardContextValue = {
    selectCard: setSelectedCardRequest,
  }

  return (
    <ErrorBoundary FallbackComponent={ErrorAlert}>
      <DialogContext.Provider value={dialogContextValue}>
        <SelectCardContext.Provider value={selectCardContextValue}>
          <Toaster />
          <RouterProvider router={router} />
          <InstallPrompt />
          {/* Add React Query DevTools (only in development) */}
          {process.env.NODE_ENV === 'development' && <ReactQueryDevtools initialIsOpen={false} />}
        </SelectCardContext.Provider>
      </DialogContext.Provider>
    </ErrorBoundary>
  )
}

export default App
