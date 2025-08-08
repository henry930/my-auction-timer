import React, { useReducer, useEffect, useRef, useState } from 'react';

// Fetch server time from TimeAPI.io (returns server "now" in ms) with timeout
const fetchServerTime = async (simulateServerFail: boolean, timeoutMs = 2000): Promise<number> => {
  if (simulateServerFail) throw new Error('Server unreachable');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch('https://timeapi.io/api/Time/current/zone?timeZone=UTC', { signal: controller.signal });
    clearTimeout(timeout);
    const data = await res.json();
    if (!data.dateTime) throw new Error('Invalid server time');
    // dateTime is in ISO format, e.g. "2024-08-08T13:45:12.1234567"
    return new Date(data.dateTime).getTime();
  } catch (e) {
    clearTimeout(timeout);
    throw new Error('Server unreachable or timeout');
  }
};

type TimerState = {
  auctionEndTime: number | null; // always in server time reference
  isUsingLocal: boolean;
  serverOffset: number; // serverNow - localNow
  status: string;
  isRunning: boolean;
  justReset: boolean;
  fallbackToLocal?: boolean;
};

type TimerAction =
  | { type: 'RESET' }
  | { type: 'START'; auctionEndTime: number; serverOffset: number }
  | { type: 'SET_STATUS'; status: string }
  | { type: 'SET_RUNNING'; isRunning: boolean }
  | { type: 'SET_ALL'; payload: TimerState };

const initialState: TimerState = {
  auctionEndTime: null,
  isUsingLocal: true,
  serverOffset: 0,
  status: 'Using Local Clock',
  isRunning: false,
  justReset: true,
  fallbackToLocal: false,
};

function timerReducer(state: TimerState, action: TimerAction): TimerState {
  switch (action.type) {
    case 'RESET':
      return { ...state, auctionEndTime: null, isRunning: false, justReset: true, status: state.isUsingLocal ? 'Using Local Clock' : 'Online (Server Time)' };
    case 'START':
      return { ...state, auctionEndTime: action.auctionEndTime, serverOffset: action.serverOffset, isRunning: true, justReset: false };
    case 'SET_STATUS':
      return { ...state, status: action.status };
    case 'SET_RUNNING':
      return { ...state, isRunning: action.isRunning };
    case 'SET_ALL':
      return { ...action.payload };
    default:
      return state;
  }
}

const SERVER_TIMEOUT_MS = 2000;

const CountdownTimer = () => {
  const [state, dispatch] = useReducer(timerReducer, initialState);
  const [timeLeft, setTimeLeft] = useState(60 * 1000);
  const [simulateServerFail, setSimulateServerFail] = useState(false);
  const animationFrameRef = useRef(0);

  // Poll server every 5 seconds if running, to recover offset if possible
  useEffect(() => {
    let intervalId: number | undefined;
    if (state.isRunning) {
      const poll = async () => {
        try {
          const serverNow = await fetchServerTime(simulateServerFail, SERVER_TIMEOUT_MS);
          const localNow = Date.now();
          const newOffset = serverNow - localNow;
          if (!state.isUsingLocal || state.fallbackToLocal) {
            dispatch({
              type: 'SET_ALL',
              payload: {
                ...state,
                isUsingLocal: false,
                serverOffset: newOffset,
                status: 'Online (Server Time)',
                fallbackToLocal: false,
              },
            });
          }
        } catch {
          if (!state.isUsingLocal || !state.fallbackToLocal) {
            dispatch({
              type: 'SET_ALL',
              payload: {
                ...state,
                isUsingLocal: true,
                serverOffset: state.serverOffset, // keep last known offset
                status: 'Server Unreachable: Fallback to Local Clock',
                fallbackToLocal: true,
              },
            });
          }
        }
      };
      poll();
      intervalId = window.setInterval(poll, 5000);
    }
    return () => {
      if (intervalId) clearInterval(intervalId);
    };
  }, [state.isRunning, state.isUsingLocal, state.fallbackToLocal, simulateServerFail]);

  // Timer effect
  useEffect(() => {
    if (!state.isRunning) {
      if (state.justReset) setTimeLeft(60 * 1000);
      return;
    }
    const tick = () => {
      if (state.auctionEndTime === null) {
        animationFrameRef.current = requestAnimationFrame(tick);
        return;
      }
      const now = Date.now();
      // Always use server reference for deadline
      const currentTime = now + state.serverOffset; // always estimate server time
      const newTimeLeft = state.auctionEndTime - currentTime;
      setTimeLeft(newTimeLeft);

      // Console log all time values and mode
      console.log({
        mode: state.isUsingLocal ? 'local' : 'server',
        localNow: now,
        serverNow: now + state.serverOffset,
        auctionEndTime: state.auctionEndTime,
        timeLeft: newTimeLeft,
      });

      if (newTimeLeft > 0) {
        animationFrameRef.current = requestAnimationFrame(tick);
      } else {
        dispatch({ type: 'SET_RUNNING', isRunning: false });
      }
    };
    animationFrameRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(animationFrameRef.current);
  }, [state.auctionEndTime, state.isRunning, state.isUsingLocal, state.serverOffset, state.justReset]);

  const formatTime = (ms: number) => {
    if (ms <= 0 || isNaN(ms)) return 'Auction Ended';
    const totalSeconds = Math.floor(ms / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  };

  const handleReset = () => {
    dispatch({ type: 'RESET' });
    setTimeLeft(60 * 1000);
  };

  const handleStart = async () => {
    try {
      const serverNow = await fetchServerTime(simulateServerFail, SERVER_TIMEOUT_MS);
      const localNow = Date.now();
      const offset = serverNow - localNow;
      dispatch({
        type: 'START',
        auctionEndTime: serverNow + 60 * 1000,
        serverOffset: offset,
      });
      dispatch({
        type: 'SET_STATUS',
        status: 'Online (Server Time)',
      });
    } catch {
      const now = Date.now();
      dispatch({
        type: 'START',
        auctionEndTime: now + 60 * 1000,
        serverOffset: 0,
      });
      dispatch({
        type: 'SET_STATUS',
        status: 'Server Unreachable: Fallback to Local Clock',
      });
    }
  };

  // Toggle between local and online, just flip the mode and update status
  const handleToggle = async () => {
    if (!state.isRunning) {
      dispatch({
        type: 'SET_ALL',
        payload: {
          ...state,
          isUsingLocal: !state.isUsingLocal,
          status: !state.isUsingLocal ? 'Using Local Clock' : 'Online (Server Time)',
          fallbackToLocal: false,
        },
      });
      return;
    }

    if (!state.isUsingLocal) {
      // Switch to local mode, keep offset for reference
      dispatch({
        type: 'SET_ALL',
        payload: {
          ...state,
          isUsingLocal: true,
          status: 'Using Local Clock',
          fallbackToLocal: false,
        },
      });
    } else {
      // Switch to server mode, try to update offset if possible
      try {
        const serverNow = await fetchServerTime(simulateServerFail, SERVER_TIMEOUT_MS);
        const localNow = Date.now();
        const offset = serverNow - localNow;
        dispatch({
          type: 'SET_ALL',
          payload: {
            ...state,
            isUsingLocal: false,
            serverOffset: offset,
            status: 'Online (Server Time)',
            fallbackToLocal: false,
          },
        });
      } catch {
        dispatch({
          type: 'SET_ALL',
          payload: {
            ...state,
            isUsingLocal: true,
            status: 'Server Unreachable: Fallback to Local Clock',
            fallbackToLocal: true,
          },
        });
      }
    }
  };

  const handleSimulateDisconnect = () => {
    setSimulateServerFail(true);
  };

  return (
    <div className="flex items-center justify-center min-h-screen bg-gray-900 text-white p-6 font-inter">
      <div className="bg-gray-800 p-8 rounded-2xl shadow-2xl text-center max-w-sm w-full">
        <h1 className="text-3xl font-bold mb-4 text-emerald-400">Auction Timer</h1>
        <p className="text-xl mb-6 text-gray-300">Time Remaining:</p>
        <div className="text-6xl font-mono font-extrabold text-white bg-gray-700 p-4 rounded-xl tracking-wide border-2 border-emerald-500 shadow-inner">
          {formatTime(timeLeft)}
        </div>
        <div className="mt-6 flex flex-col items-center space-y-4">
          <span className={`px-4 py-2 rounded-full font-semibold text-sm ${state.isUsingLocal ? 'bg-yellow-500 text-yellow-900' : 'bg-emerald-500 text-emerald-900'}`}>
            {state.status}
          </span>
          <button
            onClick={handleReset}
            className="px-6 py-3 rounded-full font-bold text-lg transition-colors duration-200 ease-in-out bg-purple-500 hover:bg-purple-600 text-white"
          >
            Reset
          </button>
          <button
            onClick={handleStart}
            disabled={state.isRunning}
            className={`px-6 py-3 rounded-full font-bold text-lg transition-colors duration-200 ease-in-out bg-blue-500 hover:bg-blue-600 text-white ${state.isRunning ? 'opacity-50 cursor-not-allowed' : ''}`}
          >
            Start
          </button>
          <button
            onClick={handleToggle}
            className={`px-6 py-3 rounded-full font-bold text-lg transition-colors duration-200 ease-in-out ${state.isUsingLocal ? 'bg-emerald-500 hover:bg-emerald-600 text-emerald-900' : 'bg-yellow-500 hover:bg-yellow-600 text-yellow-900'}`}
          >
            Switch to {state.isUsingLocal ? 'Online' : 'Local'}
          </button>
        </div>
      </div>
    </div>
  );
};

// The main App component to render the timer
export default function Welcome() {
  return (
    <div className="Welcome">
      <CountdownTimer />
    </div>
  );
}
